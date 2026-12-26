# Сборка Flux в контейнере.
# Полный графический app (native/*.swift, WKWebView, codesign) собирается только под macOS
# и внутри Docker недоступен. Здесь собираются кросс-платформенные части:
# Node.js-бандл UI (esbuild) и нативный pty-модуль для Linux.
FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential util-linux zsh \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Сначала зависимости — слой кэшируется, пока package.json не меняется
COPY package.json package-lock.json ./
RUN npm ci

# Исходники
COPY ui ./ui
COPY native ./native
COPY docker/pty_linux.c ./docker/

# Node-бандл UI
RUN node_modules/.bin/esbuild ui/main.js --bundle --minify --outfile=dist/main.js

# Нативный pty-модуль для Linux (forkpty из libutil, имя процесса из /proc)
RUN gcc -c docker/pty_linux.c -o dist/pty.o

# Проверка работоспособности
RUN node --version && npm --version && test -s dist/main.js && test -s dist/pty.o \
    && nm dist/pty.o | grep -q launch \
    && echo "Docker build OK: dist/main.js и dist/pty.o собраны"

CMD ["zsh"]
