// Best effort only. The preview remains editable for non-standard credentials.
export function redact(text){
  return text
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi,'[ключ скрыт]')
    .replace(/(\bBearer\s+)\S+/gi,'$1[скрыто]')
    .replace(/((?:(?<![\w-])[\w-]*(?:password|passwd|secret|token|api[_-]?key)|authorization|cookie)["']?[ \t]*[:=][ \t]*).*/gi,'$1[скрыто]')
    .replace(/\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w-]{10,}/g,'[скрыто]')
    .replace(/(\b\w+:\/\/[^\s/:]+:)[^\s@]+@/g,'$1[скрыто]@')
}
