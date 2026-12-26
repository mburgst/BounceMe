import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Release pages have a different base URL from docs/CHANGELOG.md.
function resolveLinks(line, changelogUrl) {
  return line.replace(/(`+).*?\1|\]\(([^\s)]+)/g, (match, _ticks, target) => {
    if (!target || /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(target)) return match;
    return '](' + new URL(target, changelogUrl).href;
  });
}

/**
 * Select a single version, preserving subheadings, lists and fenced examples.
 * @param {string} markdown
 * @param {string} tag
 * @param {string} changelogUrl
 */
export function versionChanges(markdown, tag, changelogUrl) {
  const version = tag.replace(/^v/, '');
  const lines = [];
  let selected = false;
  let found = false;
  let fence;

  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence || marker) {
      if (selected) lines.push(line);
      if (!fence && marker) fence = marker[1];
      else if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }

    const heading = /^ {0,3}(#{1,2})(?:[ \t]+|$)(\S*)/.exec(line);
    if (heading) {
      const label = heading[2].replace(/^\[(.+)\]$/, '$1').replace(/^v/, '');
      selected = heading[1] === '##' && label === version;
      if (selected && found) throw new Error(`Duplicate changelog entry for ${tag}`);
      if (selected) found = true;
    } else if (selected) {
      lines.push(resolveLinks(line, changelogUrl));
    }
  }
  return lines.join('\n').trim();
}

/**
 * @param {string} markdown
 * @param {string} tag
 * @param {string} repository
 */
export function releaseNotes(markdown, tag, repository) {
  const version = tag.replace(/^v/, '');
  const base = `https://github.com/${repository}`;
  const changelog = `${base}/blob/${tag}/docs/CHANGELOG.md`;
  const changes = versionChanges(markdown, tag, changelog);
  if (!changes) throw new Error(`No changelog entry for ${tag}`);
  const zip = `BounceMe-Web-${version}.zip`;
  return [
    `## What's new\n\n${changes}`,
    `[Full changelog](${changelog})`,
    '## Download',
    `[Download ${zip}](${base}/releases/download/${tag}/${zip}). Extract the archive and serve the folder containing \`index.html\` over HTTP or HTTPS. No build step is required.`,
  ].join('\n\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = process.argv[2];
  if (!tag) throw new Error('Usage: node scripts/release-notes.mjs <tag>');
  const markdown = readFileSync(new URL('../docs/CHANGELOG.md', import.meta.url), 'utf8');
  console.log(releaseNotes(markdown, tag, process.env.GITHUB_REPOSITORY || 'mburgst/BounceMe'));
}
