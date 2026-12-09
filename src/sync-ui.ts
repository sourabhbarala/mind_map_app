// GitHub sync: running syncs, the status line, and the setup dialog.

import { GitHubError, GitHubRemote, parseRepo } from "./github.js";
import { sync, type SyncResult } from "./sync.js";
import {
  browserLocalStore,
  getGitHubSettings,
  getLastSync,
  resetSyncState,
  setGitHubSettings,
  setLastSync,
} from "./storage.js";

export type SyncState =
  | { kind: "off" }
  | { kind: "syncing" }
  | { kind: "ok"; at: number; summary: string }
  | { kind: "error"; message: string };

let running: Promise<SyncResult | null> | null = null;
let state: SyncState = { kind: "off" };
const listeners = new Set<(s: SyncState) => void>();

export function syncState(): SyncState {
  if (!getGitHubSettings()) return { kind: "off" };
  if (state.kind === "off") {
    const last = getLastSync();
    return last ? { kind: "ok", at: last, summary: "" } : { kind: "ok", at: 0, summary: "" };
  }
  return state;
}

export function isSyncing(): boolean {
  return running !== null;
}

export function onSyncState(fn: (s: SyncState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setState(s: SyncState): void {
  state = s;
  for (const fn of listeners) fn(s);
}

/** Runs a sync if GitHub is set up. Returns null if not set up or it failed. */
export function runSync(): Promise<SyncResult | null> {
  if (running) return running;
  const settings = getGitHubSettings();
  if (!settings) return Promise.resolve(null);
  setState({ kind: "syncing" });
  running = (async () => {
    try {
      const result = await sync(browserLocalStore, new GitHubRemote(settings));
      const now = Date.now();
      setLastSync(now);
      if (result.errors.length) {
        setState({
          kind: "error",
          message: `${result.errors.length} map${result.errors.length === 1 ? "" : "s"} couldn't sync. ${result.errors[0]}`,
        });
      } else {
        setState({ kind: "ok", at: now, summary: describe(result) });
      }
      return result;
    } catch (err) {
      setState({ kind: "error", message: friendlyError(err) });
      return null;
    } finally {
      running = null;
    }
  })();
  return running;
}

function describe(r: SyncResult): string {
  const parts: string[] = [];
  if (r.downloaded) parts.push(`${r.downloaded} received`);
  if (r.uploaded) parts.push(`${r.uploaded} sent`);
  if (r.deletedLocal + r.deletedRemote) parts.push(`${r.deletedLocal + r.deletedRemote} deleted`);
  if (r.conflicts) parts.push(`${r.conflicts} edited on two devices: both versions kept (look for "conflict copy")`);
  return parts.join(" · ");
}

function friendlyError(err: unknown): string {
  if (err instanceof GitHubError) return err.message;
  if (err instanceof TypeError) return "Offline or GitHub unreachable. Will try again later.";
  return err instanceof Error ? err.message : String(err);
}

// ---------------------------------------------------------------- setup dialog

export function openSyncDialog(onConnected: () => void): void {
  const existing = getGitHubSettings();
  const dialog = document.createElement("dialog");
  dialog.className = "sync-dialog";
  dialog.innerHTML = `
    <form>
      <h2>GitHub sync</h2>
      <p>Keep your maps in a <b>private</b> GitHub repository so all your devices have them,
         with a full history of every change.</p>
      <label>Repository
        <input name="repo" placeholder="your-name/mind-maps-data" autocomplete="off" autocapitalize="off" spellcheck="false" required>
      </label>
      <label>Access token
        <input name="token" type="password" autocomplete="off" spellcheck="false">
      </label>
      <details>
        <summary>How do I get these?</summary>
        <ol>
          <li>On GitHub, create a new repository, for example <code>mind-maps-data</code>, and choose <b>Private</b>.</li>
          <li>On GitHub, click your profile picture → <b>Settings</b>. At the very bottom of the left sidebar, click <b>Developer settings</b>.</li>
          <li>Under <b>Personal access tokens</b>, click <b>Fine-grained tokens</b> → <b>Generate new token</b>
              (<a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">direct link</a>).</li>
          <li>Give it a name (e.g. <code>mindmap-ipad</code>) and an expiration (e.g. 90 days).</li>
          <li>Under <b>Repository access</b> choose <b>Only select repositories</b> and pick that repository.</li>
          <li>Under <b>Permissions</b>, set <b>Contents</b> to <b>Read and write</b>. Leave everything else.</li>
          <li>Click <b>Generate token</b>, copy it (GitHub shows it only once), and paste it here. Use a separate token on each device.</li>
        </ol>
        <p class="dialog-note">The token is stored only in this browser on this device, and it can only touch that one repository.</p>
      </details>
      <p class="dialog-error" role="alert" hidden></p>
      <div class="dialog-actions">
        <button type="button" class="tb-btn danger" data-dlg="disconnect" ${existing ? "" : "hidden"}>Disconnect</button>
        <span class="spacer"></span>
        <button type="button" class="tb-btn" data-dlg="cancel">Cancel</button>
        <button type="submit" class="tb-btn primary">Connect &amp; sync</button>
      </div>
    </form>`;
  document.body.appendChild(dialog);

  const form = dialog.querySelector("form")!;
  const repoInput = form.elements.namedItem("repo") as HTMLInputElement;
  const tokenInput = form.elements.namedItem("token") as HTMLInputElement;
  const errorEl = dialog.querySelector(".dialog-error") as HTMLElement;
  const submit = dialog.querySelector('button[type="submit"]') as HTMLButtonElement;
  if (existing) {
    repoInput.value = `${existing.owner}/${existing.repo}`;
    tokenInput.placeholder = "Saved (leave empty to keep it)";
  } else {
    tokenInput.placeholder = "github_pat_…";
    tokenInput.required = true;
  }

  const close = () => {
    dialog.close();
    dialog.remove();
  };
  const showError = (msg: string) => {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  };

  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  dialog.querySelector('[data-dlg="cancel"]')!.addEventListener("click", close);
  dialog.querySelector('[data-dlg="disconnect"]')!.addEventListener("click", () => {
    if (!confirm("Stop syncing on this device? Your maps stay on this device and on GitHub.")) return;
    setGitHubSettings(null);
    resetSyncState();
    setState({ kind: "off" });
    close();
    onConnected();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const repo = parseRepo(repoInput.value);
    if (!repo) return showError('Enter the repository as "owner/name", for example your-name/mind-maps-data.');
    const token = tokenInput.value.trim() || existing?.token || "";
    if (!token) return showError("Paste your access token.");

    submit.disabled = true;
    submit.textContent = "Checking…";
    try {
      const remote = new GitHubRemote({ ...repo, branch: "", token });
      const info = await remote.check();
      if (!info.isPrivate) {
        return showError(
          "That repository is public: anyone could read your maps. Make it private in its GitHub settings, or use a private repository.",
        );
      }
      if (!info.canWrite) return showError('The token can read but not write. Give it "Contents: Read and write".');
      const sameRepo = existing && existing.owner === repo.owner && existing.repo === repo.repo;
      if (!sameRepo) resetSyncState();
      setGitHubSettings({ ...repo, branch: info.defaultBranch, token });
      close();
      onConnected();
    } catch (err) {
      showError(friendlyError(err));
    } finally {
      submit.disabled = false;
      submit.textContent = "Connect & sync";
    }
  });

  dialog.showModal();
  (existing ? tokenInput : repoInput).focus();
}
