typeset -g _flux_dir="$ZDOTDIR"
export ZDOTDIR="${FLUX_ORIGINAL_DIR:-$HOME}"
unset FLUX_ORIGINAL_DIR
if [[ -z "$HISTFILE" || "$HISTFILE" == "$_flux_dir/"* ]]; then
  HISTFILE="$ZDOTDIR/.zsh_history"
fi
[[ -r "$ZDOTDIR/.zshenv" ]] && source "$ZDOTDIR/.zshenv"
typeset -g _flux_user_dir="$ZDOTDIR"
export ZDOTDIR="$_flux_dir"
