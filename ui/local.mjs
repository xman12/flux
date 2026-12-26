// Only analyze bounded zsh command blocks originating from a manual submission.
// Interactive sessions can include terminal transcripts and hidden prompts.
export function skipLocal(cmd,out){
  if(/(?:^|[\s/])(?:ssh|sshpass|sftp|mosh|tmux|screen|zsh|bash|fish|sh|pwsh)(?:\s|$)/i.test(cmd))return 'Отдельный сеанс'
  if(/(?:^|[\s/])(?:printenv|env|set|export|history|fc|security|passwd|ssh-add|op|pass|gpg|keychain)(?:\s|$)/i.test(cmd)||
    /(?:\.env\b|\.ssh\/|\.netrc\b|\.npmrc\b|\.pem\b|\.key\b|password|passwd|passphrase|api[_-]?key|secret|token|authorization|cookie)/i.test(cmd)||
    /(?:-----BEGIN [^-\n]*PRIVATE KEY-----|password:|passphrase:|пароль:|verification code:)/i.test(out))return 'Пропущено · секреты'
  return ''
}
