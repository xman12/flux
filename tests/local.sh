set -eu
OLLAMA_HOST=127.0.0.1:21567 OLLAMA_NO_CLOUD=1 ollama serve > dist/test-ollama.log 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
sleep 2
kill -0 "$server"
FLUX_TEST_AI=1 bash test.sh
