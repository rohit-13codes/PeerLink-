const REDACTION_PATTERNS: Array<[RegExp, string]> = [
  [/peerlink_session=[^;\s]+/gi, 'peerlink_session=[REDACTED]'],
  [/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]'],
  [/"(password|passwordHash|token|tokenHash|credential|secret|TURN_SHARED_SECRET)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"'],
];

/** Scrubs session tokens, passwords, and credentials before writing error/audit logs. */
export function redactSensitiveText(input: string): string {
  let output = input;
  for (const [pattern, replacement] of REDACTION_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}
