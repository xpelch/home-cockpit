package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"syscall"
	"time"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
	"github.com/xpelch/home-cockpit/internal/prstatus"
	"github.com/xpelch/home-cockpit/internal/radar"
	"github.com/xpelch/home-cockpit/internal/server"
	"github.com/xpelch/home-cockpit/internal/workspace"
	"github.com/xpelch/home-cockpit/web"
)

var version = "0.3.0"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintf(os.Stderr, "home-cockpit: %v\n", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	flagSet := flag.NewFlagSet("home-cockpit", flag.ContinueOnError)
	port := flagSet.Int("port", 4318, "loopback TCP port to listen on")
	noOpen := flagSet.Bool("no-open", false, "do not launch the browser automatically")
	showVersion := flagSet.Bool("version", false, "print version and exit")

	if err := flagSet.Parse(args); err != nil {
		return err
	}
	if *showVersion {
		fmt.Printf("home-cockpit %s\n", version)
		return nil
	}

	startPath, err := resolveStartPath(flagSet.Args())
	if err != nil {
		return err
	}

	homeRoot, err := workspace.DiscoverRoot(startPath)
	if err != nil {
		return err
	}

	config, err := workspace.LoadConfig(homeRoot)
	if err != nil {
		return err
	}

	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))

	registryPath, regErr := workspace.DefaultRegistryPath()
	if regErr == nil {
		if _, err := workspace.RegisterWorkspace(registryPath, homeRoot, config.Name, time.Now().UTC()); err != nil {
			logger.Warn("unable to update workspace registry", "error", err)
		}
	}

	staticFS, err := web.DistFS()
	if err != nil {
		return fmt.Errorf("load embedded frontend: %w", err)
	}

	runner := gitinfo.ExecRunner{}

	cockpitServer, err := server.New(server.Options{
		HomeRoot:     homeRoot,
		Config:       config,
		RegistryPath: registryPath,
		Inspector:    gitinfo.NewInspector(runner),
		PRFetcher:    prstatus.NewFetcher(runner),
		Radar:        radar.NewScanner(),
		Runner:       runner,
		StaticFS:     staticFS,
		Logger:       logger,
	})
	if err != nil {
		return err
	}

	address := fmt.Sprintf("127.0.0.1:%d", *port)
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", address, err)
	}

	boundURL := fmt.Sprintf("http://%s", listener.Addr().String())
	logger.Info("home-cockpit listening", "url", boundURL, "workspace", config.Name, "root", homeRoot)

	httpServer := &http.Server{
		Handler:           cockpitServer,
		ReadHeaderTimeout: 5 * time.Second,
	}

	if !*noOpen {
		openBrowserAsync(boundURL, logger)
	}

	shutdownCtx, stopSignals := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stopSignals()

	cockpitServer.WarmTelemetryAsync(shutdownCtx)

	serveErrCh := make(chan error, 1)
	go func() {
		err := httpServer.Serve(listener)
		if errors.Is(err, http.ErrServerClosed) {
			serveErrCh <- nil
			return
		}
		serveErrCh <- err
	}()

	select {
	case serveErr := <-serveErrCh:
		return serveErr
	case <-shutdownCtx.Done():
		gracefulCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(gracefulCtx)
		return <-serveErrCh
	}
}

func resolveStartPath(positional []string) (string, error) {
	if len(positional) > 0 {
		return positional[0], nil
	}
	cwd, err := os.Getwd()
	if err != nil {
		return "", fmt.Errorf("read current directory: %w", err)
	}
	return cwd, nil
}

func openBrowserAsync(targetURL string, logger *slog.Logger) {
	go func() {
		var command *exec.Cmd
		switch runtime.GOOS {
		case "windows":
			command = exec.Command("rundll32", "url.dll,FileProtocolHandler", targetURL)
		case "darwin":
			command = exec.Command("open", targetURL)
		default:
			command = exec.Command("xdg-open", targetURL)
		}
		if err := command.Start(); err != nil {
			logger.Warn("unable to open browser automatically", "url", targetURL, "error", err)
		}
	}()
}
