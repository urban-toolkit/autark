import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

// Include intervening failed pushes. With no baseline the planner also checks the latest commit.
export function mainBase(repository, cwd) {
    if (!repository) return;
    try {
        const options = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
        const head = execFileSync('git', ['rev-parse', 'HEAD'], options).trim();
        const candidates = execFileSync('gh', ['api', 'repos/' + repository +
            '/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=20',
            '--jq', '.workflow_runs[].head_sha'], { ...options, timeout: 20000 });
        for (const sha of candidates.trim().split('\n')) {
            if (sha === head || !/^[a-f0-9]{40}$/.test(sha)) continue;
            try {
                execFileSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], options);
                return sha;
            } catch { /* Try an earlier successful ancestor. */ }
        }
    } catch { /* The planner will use the shared-input fallback. */ }
}

if (import.meta.main) {
    const base = mainBase(process.env.GITHUB_REPOSITORY, process.cwd());
    appendFileSync(process.env.GITHUB_OUTPUT, 'sha=' + (base ?? '') + '\n');
}
