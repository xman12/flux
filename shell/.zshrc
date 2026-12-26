export ZDOTDIR="$_flux_user_dir"
[[ -r "$ZDOTDIR/.zshrc" ]] && source "$ZDOTDIR/.zshrc"
typeset -g _flux_user_dir="$ZDOTDIR"
export ZDOTDIR="$_flux_dir"
