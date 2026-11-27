package actions

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

type pickerTestRunner struct {
	executable string
	args       []string
	output     []byte
	err        error
}

func (runner *pickerTestRunner) Run(_ context.Context, _ string, name string, args ...string) ([]byte, error) {
	runner.executable = name
	runner.args = append([]string(nil), args...)
	return runner.output, runner.err
}

func TestBuildFolderPickerCommand(t *testing.T) {
	pwshExe, pwshArgs, err := BuildFolderPickerCommand("windows", `c:\Programming\home-repo`, true, false, false)
	if err != nil {
		t.Fatalf("windows pwsh picker: %v", err)
	}
	if pwshExe != "pwsh" || len(pwshArgs) != 6 || !strings.Contains(pwshArgs[5], "FolderBrowserDialog") || !strings.Contains(pwshArgs[5], "$owner.TopMost = $true") || !strings.Contains(pwshArgs[5], "ShowDialog($owner)") {
		t.Fatalf("unexpected windows pwsh command: %s %v", pwshExe, pwshArgs)
	}

	winExe, winArgs, err := BuildFolderPickerCommand("windows", `c:\Programming\home-repo`, false, false, false)
	if err != nil {
		t.Fatalf("windows powershell picker: %v", err)
	}
	if winExe != "powershell" || len(winArgs) != 6 || !strings.Contains(winArgs[5], "FolderBrowserDialog") || !strings.Contains(winArgs[5], "$owner.TopMost = $true") {
		t.Fatalf("unexpected windows powershell command: %s %v", winExe, winArgs)
	}

	macExe, macArgs, err := BuildFolderPickerCommand("darwin", "/Users/xavier/code", false, false, false)
	if err != nil {
		t.Fatalf("darwin picker: %v", err)
	}
	if macExe != "osascript" || len(macArgs) != 4 || macArgs[1] != "activate" || !strings.Contains(macArgs[3], "/Users/xavier/code") {
		t.Fatalf("unexpected darwin command: %s %v", macExe, macArgs)
	}

	zenExe, zenArgs, err := BuildFolderPickerCommand("linux", "/home/xavier", false, true, true)
	if err != nil || zenExe != "zenity" || !reflect.DeepEqual(zenArgs, []string{"--file-selection", "--directory", "--title=Select a home-repo folder", "--filename=/home/xavier/"}) {
		t.Fatalf("unexpected zenity command: %s %v (%v)", zenExe, zenArgs, err)
	}

	kdeExe, kdeArgs, err := BuildFolderPickerCommand("linux", "/home/xavier", false, false, true)
	if err != nil || kdeExe != "kdialog" || !reflect.DeepEqual(kdeArgs, []string{"--getexistingdirectory", "/home/xavier"}) {
		t.Fatalf("unexpected kdialog command: %s %v (%v)", kdeExe, kdeArgs, err)
	}

	if _, _, err := BuildFolderPickerCommand("linux", "/home/xavier", false, false, false); err == nil {
		t.Fatalf("expected error when neither zenity nor kdialog is installed")
	}
}

func TestPickFolder(t *testing.T) {
	noLookup := func(string) (string, error) { return "", errors.New("not found") }

	selectedRunner := &pickerTestRunner{output: []byte("c:\\Programming\\work-home-repo\r\n")}
	selectedPath, cancelled, err := PickFolderWithOptions(context.Background(), selectedRunner, `c:\Programming`, "windows", noLookup)
	if err != nil || cancelled || selectedPath != `c:\Programming\work-home-repo` {
		t.Fatalf("selected = (%q, %v, %v), want path without cancel/error", selectedPath, cancelled, err)
	}

	emptyRunner := &pickerTestRunner{output: []byte("   ")}
	selectedPath, cancelled, err = PickFolderWithOptions(context.Background(), emptyRunner, `c:\Programming`, "windows", noLookup)
	if err != nil || !cancelled || selectedPath != "" {
		t.Fatalf("empty output = (%q, %v, %v), want cancelled=true", selectedPath, cancelled, err)
	}

	cancelErrRunner := &pickerTestRunner{err: errors.New("exit status 1")}
	selectedPath, cancelled, err = PickFolderWithOptions(context.Background(), cancelErrRunner, `c:\Programming`, "windows", noLookup)
	if err != nil || !cancelled || selectedPath != "" {
		t.Fatalf("exit 1 = (%q, %v, %v), want cancelled=true", selectedPath, cancelled, err)
	}

	macCancelRunner := &pickerTestRunner{output: []byte("User canceled."), err: errors.New("exit status 1")}
	selectedPath, cancelled, err = PickFolderWithOptions(context.Background(), macCancelRunner, `/tmp`, "darwin", noLookup)
	if err != nil || !cancelled || selectedPath != "" {
		t.Fatalf("mac cancel = (%q, %v, %v), want cancelled=true", selectedPath, cancelled, err)
	}

	linuxZenityRunner := &pickerTestRunner{output: []byte("/home/dev/home-repo\n")}
	selectedPath, cancelled, err = PickFolderWithOptions(
		context.Background(),
		linuxZenityRunner,
		"/home/dev",
		"linux",
		func(name string) (string, error) {
			if name == "zenity" {
				return "/usr/bin/zenity", nil
			}
			return "", errors.New("not found")
		},
	)
	if err != nil || cancelled || selectedPath != "/home/dev/home-repo" {
		t.Fatalf("linux zenity = (%q, %v, %v), want path", selectedPath, cancelled, err)
	}
}
