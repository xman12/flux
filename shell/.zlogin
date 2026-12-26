export ZDOTDIR="$_flux_user_dir"
[[ -r "$ZDOTDIR/.zlogin" ]] && source "$ZDOTDIR/.zlogin"
unset _flux_user_dir _flux_dir
autoload -Uz add-zsh-hook
_flux_before() {
  local cmd="${1//[[:cntrl:]]/ }"
  printf '\033]777;C%s\007' "${cmd[1,2000]}"
}
_flux_after() {
  local result=$?
  printf '\033]777;D%d;%s\007' "$result" "${PWD//[[:cntrl:]]/?}"
}
add-zsh-hook preexec _flux_before
add-zsh-hook precmd _flux_after
