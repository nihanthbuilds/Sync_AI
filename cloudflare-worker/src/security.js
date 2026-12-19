const SECRET_PATTERNS = [
  { label: "STRIPE_LIVE_KEY", regex: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { label: "STRIPE_WEBHOOK_SECRET", regex: /\bwhsec_[A-Za-z0-9]{16,}\b/g },
  { label: "ANTHROPIC_KEY", regex: /\bsk-ant-[A-Za-z0-9\-_]{16,}\b/g },
  { label: "OPENAI_OR_PROJECT_KEY", regex: /\bsk-(?:proj-)?[A-Za-z0-9\-_]{20,}\b/g },
  { label: "GEMINI_API_KEY", regex: /\b(?:AIza[0-9A-Za-z\-_]{28,}|AQ\.[A-Za-z0-9\-_]{20,})\b/g },
  { label: "GROQ_API_KEY", regex: /\bgsk_[A-Za-z0-9]{20,}\b/g },
  { label: "XAI_API_KEY", regex: /\bxai-[A-Za-z0-9\-_]{20,}\b/g },
  { label: "NVIDIA_API_KEY", regex: /\bnvapi-[A-Za-z0-9\-_]{20,}\b/g },
  { label: "HINDSIGHT_KEY", regex: /\bhsk?_[A-Za-z0-9\-_]{16,}\b/g },
  { label: "AWS_ACCESS_KEY", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: "GITHUB_TOKEN", regex: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/g },
  { label: "BEARER_TOKEN", regex: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi },
  {
    label: "DB_URI_CREDENTIALS",
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@/gi,
  },
  {
    label: "ENV_SECRET_ASSIGNMENT",
    regex: /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY)[A-Z0-9_]*)\s*=\s*['"]?([A-Za-z0-9\-._~+/=]{10,})['"]?/gi,
  },
];

export function stripSecrets(text) {
  if (!text) return { cleaned: text, redactions: [] };
  let sanitized = String(text);
  const redactions = [];

  for (const pat of SECRET_PATTERNS) {
    if (pat.label === "ENV_SECRET_ASSIGNMENT") {
      sanitized = sanitized.replace(pat.regex, (_, keyName) => {
        redactions.push({ type: pat.label, key: keyName });
        return `${keyName}=[REDACTED:${pat.label}]`;
      });
    } else if (pat.label === "DB_URI_CREDENTIALS") {
      sanitized = sanitized.replace(pat.regex, (match) => {
        const scheme = match.split("://")[0];
        redactions.push({ type: pat.label });
        return `${scheme}://[REDACTED_USER]:[REDACTED_PASSWORD]@`;
      });
    } else if (pat.label === "BEARER_TOKEN") {
      sanitized = sanitized.replace(pat.regex, () => {
        redactions.push({ type: pat.label });
        return "Bearer [REDACTED:BEARER_TOKEN]";
      });
    } else {
      sanitized = sanitized.replace(pat.regex, () => {
        redactions.push({ type: pat.label });
        return `[REDACTED:${pat.label}]`;
      });
    }
  }

  return { cleaned: sanitized, redactions };
}

export function stripSecretsFromObject(payload) {
  const allRedactions = [];
  function walk(node) {
    if (typeof node === "string") {
      const { cleaned, redactions } = stripSecrets(node);
      allRedactions.push(...redactions);
      return cleaned;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      const out = {};
      for (const [k, v] of Object.entries(node)) out[k] = walk(v);
      return out;
    }
    return node;
  }
  return { cleaned: walk(payload), redactions: allRedactions };
}
