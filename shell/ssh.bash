# Per-session Bash integration. No files are installed on the remote host.
if [[ -r ~/.bashrc ]]; then source ~/.bashrc; fi
__flux_prompt() {
  local status=$?
  local path="${PWD//[[:cntrl:]]/?}"
  printf '\033]133;D;%d\007\033]7;file://%s%s\007' "$status" "${HOSTNAME//[^a-zA-Z0-9.-]/}" "${path//%/%25}"
  return "$status"
}
if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a"* ]]; then
  PROMPT_COMMAND=(__flux_prompt "${PROMPT_COMMAND[@]}")
else
  PROMPT_COMMAND="__flux_prompt${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
fi
PS1="$PS1"'\[\e]133;B\a\]'
