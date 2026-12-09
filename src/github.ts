// Talks to the GitHub REST API to store maps as files in a repository: maps/<id>.json.

import type { RemoteStore } from "./sync.js";

export interface GitHubSettings {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}

const API = "https://api.github.com";
const DIR = "maps";

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Parses "owner/repo" or a github.com URL. */
export function parseRepo(input: string): { owner: string; repo: string } | null {
  const m = input
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "")
    .match(/^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

export class GitHubRemote implements RemoteStore {
  constructor(
    private s: GitHubSettings,
    private fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {}

  private async request(method: string, path: string, body?: unknown, raw = false): Promise<Response> {
    const res = await this.fetchFn(`${API}/repos/${this.s.owner}/${this.s.repo}/${path}`, {
      method,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${this.s.token}`,
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return res;
  }

  private async fail(res: Response, what: string): Promise<never> {
    let detail = "";
    try {
      detail = ((await res.json()) as { message?: string }).message ?? "";
    } catch {
      /* no JSON body */
    }
    const reason =
      res.status === 401
        ? "GitHub rejected the token (it may be wrong or expired)"
        : res.status === 403
          ? "the token isn't allowed to do this. It needs \"Contents: Read and write\" on this repository"
          : res.status === 404
            ? "repository not found. Check the name, and that the token has access to it"
            : res.status === 409 || res.status === 422
              ? "it changed on GitHub during the sync. Sync again"
              : `GitHub error ${res.status}${detail ? ` (${detail})` : ""}`;
    throw new GitHubError(`Couldn't ${what}: ${reason}`, res.status);
  }

  /** Checks the repository is reachable, writable, and private. Returns its default branch. */
  async check(): Promise<{ defaultBranch: string; isPrivate: boolean; canWrite: boolean }> {
    const res = await this.fetchFn(`${API}/repos/${this.s.owner}/${this.s.repo}`, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${this.s.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    });
    if (!res.ok) await this.fail(res, "connect");
    const info = (await res.json()) as { default_branch: string; private: boolean; permissions?: { push?: boolean } };
    return { defaultBranch: info.default_branch, isPrivate: info.private, canWrite: info.permissions?.push !== false };
  }

  async list(): Promise<Map<string, string>> {
    const res = await this.request("GET", `contents/${DIR}?ref=${encodeURIComponent(this.s.branch)}`);
    // No maps folder yet, or a brand-new empty repository: nothing synced so far.
    if (res.status === 404) return new Map();
    if (!res.ok) await this.fail(res, "list maps");
    const items = (await res.json()) as Array<{ type: string; name: string; sha: string }>;
    const out = new Map<string, string>();
    if (Array.isArray(items)) {
      for (const it of items) {
        if (it.type === "file" && it.name.endsWith(".json")) out.set(it.name.slice(0, -5), it.sha);
      }
    }
    return out;
  }

  async get(id: string): Promise<string> {
    const res = await this.request("GET", `contents/${DIR}/${id}.json?ref=${encodeURIComponent(this.s.branch)}`, undefined, true);
    if (!res.ok) await this.fail(res, "download a map");
    return res.text();
  }

  async put(id: string, text: string, sha: string | null, message: string): Promise<string> {
    const body: Record<string, string> = { message, content: utf8ToBase64(text), branch: this.s.branch };
    if (sha) body.sha = sha;
    const res = await this.request("PUT", `contents/${DIR}/${id}.json`, body);
    if (!res.ok) await this.fail(res, "upload a map");
    return ((await res.json()) as { content: { sha: string } }).content.sha;
  }

  async remove(id: string, sha: string, message: string): Promise<void> {
    const res = await this.request("DELETE", `contents/${DIR}/${id}.json`, { message, sha, branch: this.s.branch });
    if (res.status === 404) return; // already gone
    if (!res.ok) await this.fail(res, "delete a map");
  }
}

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
