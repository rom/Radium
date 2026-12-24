# Radium build targets. `make help` lists them.
BIN      ?= bin/radium
VERSION  ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS  := -s -w -X github.com/rom/radium/internal/server.Version=$(VERSION)
GOFLAGS  := -trimpath -buildvcs=false
# CGO must stay off: the sandbox uses AllThreadsSyscall, which needs a pure Go runtime.
export CGO_ENABLED=0

PORT     ?= 8088
ARGS     ?=

.PHONY: help build run dev test vet fmt check certs dist clean install docker

help: ## list targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-10s %s\n", $$1, $$2}'

build: ## build bin/radium (web client embedded)
	go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o $(BIN) ./cmd/radium

run: build ## build and run on PORT (default 8088)
	./$(BIN) -port $(PORT) -data-dir data $(ARGS)

dev: build ## run serving web/ from disk (edit and reload, no rebuild)
	./$(BIN) -port $(PORT) -data-dir data -static-dir web -log-level debug $(ARGS)

test: ## run the Go tests and the translation check (needs Node.js)
	go test ./...
	@if command -v node >/dev/null; then node --test tools/i18n.test.mjs; else echo "node not found: skipping the translation check"; fi

vet: ## go vet
	go vet ./...

fmt: ## gofmt
	gofmt -w cmd internal web

check: vet test ## vet, tests, gofmt and a JS syntax check
	@test -z "$$(gofmt -l cmd internal web)" || (gofmt -l cmd internal web; exit 1)
	@if command -v node >/dev/null; then for f in $$(find web/js -name '*.js'); do node --check $$f || exit 1; done; echo "js ok"; fi

certs: ## self-signed certificate in ./tls (for -tls)
	scripts/gen-selfsigned.sh -o tls

dist: ## static release binaries for linux amd64 and arm64
	@mkdir -p dist
	GOOS=linux GOARCH=amd64 go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o dist/radium-linux-amd64 ./cmd/radium
	GOOS=linux GOARCH=arm64 go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o dist/radium-linux-arm64 ./cmd/radium

install: build ## install as a hardened systemd service (needs root)
	sudo scripts/install.sh -b $(BIN)

docker: ## container image (podman or docker)
	$$(command -v podman || command -v docker) build -t radium:$(VERSION) -f deploy/Containerfile .

clean: ## remove build output
	go clean
	rm -f $(BIN) dist/radium-linux-amd64 dist/radium-linux-arm64
