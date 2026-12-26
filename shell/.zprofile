export ZDOTDIR="$_flux_user_dir"
[[ -r "$ZDOTDIR/.zprofile" ]] && source "$ZDOTDIR/.zprofile"
typeset -g _flux_user_dir="$ZDOTDIR"
export ZDOTDIR="$_flux_dir"
