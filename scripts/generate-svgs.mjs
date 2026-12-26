#!/usr/bin/env node

/**
 * Generates dark and light theme SVGs for the edhw GitHub profile README.
 *
 * Data source:
 *   - Uses GitHub GraphQL API via PROFILE_STATS_TOKEN / GH_TOKEN / GITHUB_TOKEN if set,
 *     otherwise delegates to the locally authenticated `gh` CLI.
 *   - Aggregates languages and activity across all owned non-fork repositories
 *     (both public and private) without ever querying or exposing private repo names.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..");
const ASSETS_DIR = resolve(ROOT_DIR, "assets");

const PROFILE = {
  displayName: "Eduardo",
  handle: "@edhw",
  role: "IT & Systems Analyst  ·  Infrastructure, Dev, AI & Automation",
  location: "Brazil",
  website: "edhw.com.br",
  pillars: ["Infrastructure", "Networking", "AI & Automation", "Full-Stack Dev"],
};

const THEMES = {
  dark: {
    id: "dark",
    bgStart: "#111722",
    bgEnd: "#0C1118",
    surface: "#151D29",
    surfaceBorder: "#243044",
    outerBorder: "#263347",
    divider: "#202B3D",
    grid: "#1F2C40",
    gridOpacity: "0.42",
    textPrimary: "#F0F6FC",
    textSecondary: "#9AA7B8",
    textMuted: "#738297",
    accent: "#38BDF8",
    accentSoft: "#0EA5E9",
    accentPillBg: "#13263A",
    accentPillBorder: "#1E3F5E",
    accentPillText: "#7DD3FC",
    chipBg: "#151F2E",
    chipBorder: "#253449",
    chipText: "#CBD5E1",
    statusDot: "#34D399",
    statusGlow: "#10B981",
    trackBg: "#1E293B",
    otherColor: "#64748B",
    nodeStroke: "#38BDF8",
    nodeFill: "#0F172A",
    nodeGlowOpacity: "0.14",
  },
  light: {
    id: "light",
    bgStart: "#FFFFFF",
    bgEnd: "#F6F9FC",
    surface: "#FFFFFF",
    surfaceBorder: "#DCE4EE",
    outerBorder: "#D0DBE8",
    divider: "#E2E8F0",
    grid: "#CBD5E1",
    gridOpacity: "0.52",
    textPrimary: "#0F172A",
    textSecondary: "#475569",
    textMuted: "#64748B",
    accent: "#0284C7",
    accentSoft: "#0369A1",
    accentPillBg: "#E0F2FE",
    accentPillBorder: "#BAE6FD",
    accentPillText: "#0369A1",
    chipBg: "#F1F5F9",
    chipBorder: "#CBD5E1",
    chipText: "#334155",
    statusDot: "#10B981",
    statusGlow: "#059669",
    trackBg: "#E2E8F0",
    otherColor: "#94A3B8",
    nodeStroke: "#0284C7",
    nodeFill: "#FFFFFF",
    nodeGlowOpacity: "0.10",
  },
};

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

async function runGraphQL(query, variables = {}) {
  const token =
    process.env.PROFILE_STATS_TOKEN ||
    process.env.GH_TOKEN ||
    process.env.GITHUB_TOKEN ||
    "";

  if (token) {
    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "edhw-profile-svg-generator",
      },
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`GitHub GraphQL HTTP ${response.status}: ${body}`);
    }

    const payload = await response.json();
    if (payload.errors?.length) {
      throw new Error(`GitHub GraphQL errors: ${JSON.stringify(payload.errors)}`);
    }
    return payload.data;
  }

  // Fallback to locally authenticated `gh` CLI
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, val] of Object.entries(variables)) {
    if (val !== null && val !== undefined) {
      args.push("-F", `${key}=${val}`);
    }
  }

  const raw = execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });

  const payload = JSON.parse(raw);
  if (payload.errors?.length) {
    throw new Error(`gh GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }
  return payload.data;
}

async function fetchGitHubMetrics() {
  const overviewQuery = `
    query {
      viewer {
        login
        createdAt
        followers {
          totalCount
        }
        contributionsCollection {
          contributionYears
          contributionCalendar {
            totalContributions
          }
        }
      }
    }
  `;

  const overview = await runGraphQL(overviewQuery);
  const viewer = overview.viewer;
  const years = viewer.contributionsCollection.contributionYears || [];
  const last12MonthsContributions =
    viewer.contributionsCollection.contributionCalendar?.totalContributions ?? 0;

  // Query yearly contributions across all active years (includes private/restricted contributions)
  let allTimeContributions = last12MonthsContributions;
  if (years.length > 0) {
    const yearAliases = years
      .map(
        (year) =>
          `y${year}: contributionsCollection(from: "${year}-01-01T00:00:00Z", to: "${year}-12-31T23:59:59Z") { contributionCalendar { totalContributions } }`
      )
      .join("\n");

    const yearsData = await runGraphQL(`query { viewer { ${yearAliases} } }`);
    allTimeContributions = years.reduce((sum, year) => {
      return sum + (yearsData.viewer[`y${year}`]?.contributionCalendar?.totalContributions ?? 0);
    }, 0);
  }

  // Paginate all owned non-fork repositories (public + private) without requesting repo names
  const reposQuery = `
    query ($cursor: String) {
      viewer {
        repositories(
          first: 100
          ownerAffiliations: OWNER
          isFork: false
          after: $cursor
        ) {
          totalCount
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            isPrivate
            isArchived
            stargazerCount
            languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
        }
      }
    }
  `;

  const languageTotals = new Map();
  let totalRepos = 0;
  let publicRepos = 0;
  let privateRepos = 0;
  let hasNextPage = true;
  let cursor = null;

  while (hasNextPage) {
    const pageData = await runGraphQL(reposQuery, { cursor });
    const connection = pageData.viewer.repositories;
    totalRepos = connection.totalCount;

    for (const repo of connection.nodes || []) {
      if (repo.isPrivate) {
        privateRepos += 1;
      } else {
        publicRepos += 1;
      }

      for (const edge of repo.languages?.edges || []) {
        const name = edge.node?.name;
        const size = Number(edge.size || 0);
        if (!name || size <= 0) continue;

        const existing = languageTotals.get(name) || {
          name,
          color: edge.node?.color || "#8B949E",
          bytes: 0,
        };
        existing.bytes += size;
        if (edge.node?.color) {
          existing.color = edge.node.color;
        }
        languageTotals.set(name, existing);
      }
    }

    hasNextPage = Boolean(connection.pageInfo?.hasNextPage);
    cursor = connection.pageInfo?.endCursor || null;
  }

  const sortedLanguages = [...languageTotals.values()].sort((a, b) => b.bytes - a.bytes);
  const totalBytes = sortedLanguages.reduce((sum, item) => sum + item.bytes, 0);

  const createdDate = new Date(viewer.createdAt);
  const memberSinceYear = createdDate.getUTCFullYear();
  const now = new Date();
  let yearsOnGithub = now.getUTCFullYear() - memberSinceYear;
  const hasPassedAnniversary =
    now.getUTCMonth() > createdDate.getUTCMonth() ||
    (now.getUTCMonth() === createdDate.getUTCMonth() &&
      now.getUTCDate() >= createdDate.getUTCDate());
  if (!hasPassedAnniversary) {
    yearsOnGithub = Math.max(1, yearsOnGithub - 1);
  }

  return {
    login: viewer.login,
    memberSinceYear,
    yearsOnGithub,
    followers: viewer.followers?.totalCount ?? 0,
    totalRepos,
    publicRepos,
    privateRepos,
    allTimeContributions,
    last12MonthsContributions,
    languageCount: sortedLanguages.length,
    totalBytes,
    languages: sortedLanguages,
  };
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function formatNumber(value) {
  return Number(value).toLocaleString("en-US");
}

function prepareLanguageBuckets(languages, totalBytes, otherColor) {
  if (totalBytes <= 0 || languages.length === 0) {
    return [];
  }

  const maxPrimary = 7;
  const primary = languages.slice(0, maxPrimary).map((lang) => ({
    name: lang.name,
    color: lang.color || otherColor,
    bytes: lang.bytes,
    pct: (lang.bytes / totalBytes) * 100,
  }));

  const remaining = languages.slice(maxPrimary);
  if (remaining.length > 0) {
    const otherBytes = remaining.reduce((sum, item) => sum + item.bytes, 0);
    primary.push({
      name: `Other (${remaining.length})`,
      color: otherColor,
      bytes: otherBytes,
      pct: (otherBytes / totalBytes) * 100,
    });
  }

  return primary;
}

function renderBannerSvg(theme) {
  const uid = `banner-${theme.id}`;
  const sans = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`;
  const mono = `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace`;

  // Compute pillar pill positions with comfortable cross-platform padding
  const chipMetrics = [
    { label: PROFILE.pillars[0], width: 114 },
    { label: PROFILE.pillars[1], width: 98 },
    { label: PROFILE.pillars[2], width: 128 },
    { label: PROFILE.pillars[3], width: 120 },
  ];

  let chipX = 34;
  const chipsSvg = chipMetrics
    .map((chip) => {
      const x = chipX;
      chipX += chip.width + 8;
      return `
    <g transform="translate(${x}, 130)">
      <rect width="${chip.width}" height="26" rx="6" fill="${theme.chipBg}" stroke="${theme.chipBorder}" stroke-width="1"/>
      <text x="${chip.width / 2}" y="17" text-anchor="middle" fill="${theme.chipText}" font-family="${mono}" font-size="11" font-weight="500">${escapeXml(chip.label)}</text>
    </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="184" viewBox="0 0 880 184" fill="none" role="img" aria-label="${escapeXml(`${PROFILE.displayName} (${PROFILE.handle}) — ${PROFILE.role}`)}">
  <defs>
    <linearGradient id="${uid}-bg" x1="0" y1="0" x2="880" y2="184" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${theme.bgStart}"/>
      <stop offset="100%" stop-color="${theme.bgEnd}"/>
    </linearGradient>
    <radialGradient id="${uid}-glow" cx="760" cy="78" r="210" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${theme.accent}" stop-opacity="${theme.nodeGlowOpacity}"/>
      <stop offset="100%" stop-color="${theme.accent}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${uid}-accent-line" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${theme.accent}"/>
      <stop offset="65%" stop-color="${theme.accentSoft}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="${theme.accentSoft}" stop-opacity="0"/>
    </linearGradient>
    <pattern id="${uid}-dots" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="10" cy="10" r="1" fill="${theme.grid}" opacity="${theme.gridOpacity}"/>
    </pattern>
    <linearGradient id="${uid}-dot-fade" x1="480" y1="0" x2="880" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="white" stop-opacity="0"/>
      <stop offset="45%" stop-color="white" stop-opacity="0.65"/>
      <stop offset="100%" stop-color="white" stop-opacity="1"/>
    </linearGradient>
    <mask id="${uid}-dot-mask">
      <rect x="480" y="0" width="400" height="184" fill="url(#${uid}-dot-fade)"/>
    </mask>
    <clipPath id="${uid}-clip">
      <rect x="0.5" y="0.5" width="879" height="183" rx="12"/>
    </clipPath>
  </defs>

  <g clip-path="url(#${uid}-clip)">
    <rect width="880" height="184" fill="url(#${uid}-bg)"/>
    <rect width="880" height="184" fill="url(#${uid}-glow)"/>
    <rect x="480" y="0" width="400" height="184" fill="url(#${uid}-dots)" mask="url(#${uid}-dot-mask)"/>

    <!-- Subtle top accent hairline -->
    <rect x="0" y="0" width="880" height="2.5" fill="url(#${uid}-accent-line)"/>

    <!-- Minimal infrastructure topology motif on the right -->
    <g opacity="0.92">
      <!-- Connecting links -->
      <line x1="658" y1="54" x2="742" y2="42" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>
      <line x1="658" y1="54" x2="722" y2="104" stroke="${theme.accent}" stroke-width="1.25" stroke-opacity="0.55"/>
      <line x1="742" y1="42" x2="818" y2="74" stroke="${theme.accent}" stroke-width="1.25" stroke-opacity="0.55"/>
      <line x1="722" y1="104" x2="818" y2="74" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>
      <line x1="722" y1="104" x2="788" y2="140" stroke="${theme.accent}" stroke-width="1.25" stroke-opacity="0.45"/>
      <line x1="818" y1="74" x2="788" y2="140" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>
      <line x1="658" y1="54" x2="640" y2="128" stroke="${theme.surfaceBorder}" stroke-width="1.25" stroke-dasharray="3 3"/>
      <line x1="640" y1="128" x2="722" y2="104" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>

      <!-- Topology nodes -->
      <g transform="translate(658, 54)">
        <circle r="13" fill="${theme.surface}" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>
        <rect x="-5" y="-4" width="10" height="3" rx="1" fill="${theme.textMuted}"/>
        <rect x="-5" y="1" width="10" height="3" rx="1" fill="${theme.textMuted}"/>
      </g>

      <g transform="translate(742, 42)">
        <circle r="12" fill="${theme.surface}" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>
        <circle r="3.5" fill="${theme.accent}" opacity="0.85"/>
      </g>

      <g transform="translate(722, 104)">
        <circle r="16" fill="${theme.surface}" stroke="${theme.accent}" stroke-width="1.5"/>
        <circle r="7" fill="${theme.accent}" opacity="0.16"/>
        <circle r="3.2" fill="${theme.accent}"/>
      </g>

      <g transform="translate(818, 74)">
        <circle r="14" fill="${theme.surface}" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>
        <path d="M-4.5 0 L-1.5 3 L4.5 -3" stroke="${theme.statusDot}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
      </g>

      <g transform="translate(640, 128)">
        <circle r="10" fill="${theme.surface}" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>
        <circle r="2.8" fill="${theme.textMuted}"/>
      </g>

      <g transform="translate(788, 140)">
        <circle r="11" fill="${theme.surface}" stroke="${theme.surfaceBorder}" stroke-width="1.25"/>
        <circle r="3" fill="${theme.accent}" opacity="0.75"/>
      </g>
    </g>

    <!-- Eyebrow metadata -->
    <g transform="translate(34, 34)">
      <circle cx="4" cy="4" r="3.5" fill="${theme.statusDot}"/>
      <text x="15" y="8" fill="${theme.textMuted}" font-family="${mono}" font-size="11" font-weight="500" letter-spacing="0.8">${escapeXml(`${PROFILE.location.toUpperCase()}  ·  ${PROFILE.website.toUpperCase()}`)}</text>
    </g>

    <!-- Primary identity -->
    <text x="34" y="83" fill="${theme.textPrimary}" font-family="${sans}" font-size="34" font-weight="700" letter-spacing="-0.6">${escapeXml(PROFILE.displayName)}</text>

    <!-- Handle pill -->
    <g transform="translate(178, 59)">
      <rect width="62" height="24" rx="12" fill="${theme.accentPillBg}" stroke="${theme.accentPillBorder}" stroke-width="1"/>
      <text x="31" y="16" text-anchor="middle" fill="${theme.accentPillText}" font-family="${mono}" font-size="12" font-weight="600">${escapeXml(PROFILE.handle)}</text>
    </g>

    <!-- Role subtitle -->
    <text x="34" y="110" fill="${theme.textSecondary}" font-family="${sans}" font-size="15" font-weight="500">${escapeXml(PROFILE.role)}</text>

    <!-- Focus pillars -->
    ${chipsSvg}
  </g>

  <!-- Crisp outer border -->
  <rect x="0.5" y="0.5" width="879" height="183" rx="12" stroke="${theme.outerBorder}" stroke-width="1"/>
</svg>
`;
}

function renderMetricsSvg(theme, metrics) {
  const uid = `metrics-${theme.id}`;
  const sans = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`;
  const mono = `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace`;

  const buckets = prepareLanguageBuckets(
    metrics.languages,
    metrics.totalBytes,
    theme.otherColor
  );

  // Stacked language bar geometry (x=408, y=106, width=440, height=11)
  const barX = 408;
  const barY = 106;
  const barWidth = 440;
  const barHeight = 11;
  const gap = 2;

  const visibleBuckets = buckets.filter((b) => b.pct > 0);
  const totalGap = Math.max(0, (visibleBuckets.length - 1) * gap);
  const usableWidth = Math.max(1, barWidth - totalGap);

  let currentX = barX;
  const barSegmentsSvg = visibleBuckets
    .map((bucket, idx) => {
      const isLast = idx === visibleBuckets.length - 1;
      const rawWidth = (bucket.pct / 100) * usableWidth;
      const segWidth = isLast
        ? Math.max(2, barX + barWidth - currentX)
        : Math.max(3, Number(rawWidth.toFixed(2)));
      const x = Number(currentX.toFixed(2));
      currentX += segWidth + gap;
      return `<rect x="${x}" y="${barY}" width="${segWidth}" height="${barHeight}" fill="${escapeXml(bucket.color)}"/>`;
    })
    .join("\n      ");

  // 2-column x 4-row language legend (fits up to 8 buckets cleanly)
  const colWidth = 210;
  const colGap = 20;
  const rowHeight = 36;
  const legendStartY = 134;

  const legendItemsSvg = buckets
    .map((bucket, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = barX + col * (colWidth + colGap);
      const y = legendStartY + row * rowHeight;
      const pctLabel = `${bucket.pct.toFixed(1)}%`;
      const miniFillWidth = Math.max(3, Number(((bucket.pct / 100) * colWidth).toFixed(2)));

      return `
    <g transform="translate(${x}, ${y})">
      <circle cx="4.5" cy="6.5" r="4" fill="${escapeXml(bucket.color)}"/>
      <text x="15" y="10.5" fill="${theme.textPrimary}" font-family="${sans}" font-size="12.5" font-weight="500">${escapeXml(bucket.name)}</text>
      <text x="${colWidth}" y="10.5" text-anchor="end" fill="${theme.textSecondary}" font-family="${mono}" font-size="12" font-weight="500">${escapeXml(pctLabel)}</text>
      <rect x="0" y="19" width="${colWidth}" height="4" rx="2" fill="${theme.trackBg}"/>
      <rect x="0" y="19" width="${miniFillWidth}" height="4" rx="2" fill="${escapeXml(bucket.color)}"/>
    </g>`;
    })
    .join("");

  // 2x2 KPI tiles on the left (x=30..366, y=80..268)
  const kpis = [
    {
      label: "OWNED REPOS",
      value: formatNumber(metrics.totalRepos),
      sub: "Non-fork · public & private",
      icon: `<path d="M2 3.5A1.5 1.5 0 0 1 3.5 2h9A1.5 1.5 0 0 1 14 3.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5v-9ZM4.5 5h7M4.5 8h7M4.5 11h4.5" stroke="${theme.accent}" stroke-width="1.35" stroke-linecap="round"/>`,
    },
    {
      label: "CONTRIBUTIONS",
      value: formatNumber(metrics.allTimeContributions),
      sub: `All-time · ${formatNumber(metrics.last12MonthsContributions)} last 12m`,
      icon: `<path d="M2.5 11.5 6 7.5 9 9.5 13.5 4.5M10.5 4.5h3v3" stroke="${theme.accent}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>`,
    },
    {
      label: "LANGUAGES",
      value: formatNumber(metrics.languageCount),
      sub: `${formatBytes(metrics.totalBytes)} indexed code`,
      icon: `<path d="M5.5 4.5 2.5 8l3 3.5M10.5 4.5l3 3.5-3 3.5M8.8 3.5 7.2 12.5" stroke="${theme.accent}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>`,
    },
    {
      label: "ON GITHUB",
      value: `${metrics.yearsOnGithub} yrs`,
      sub: `Member since ${metrics.memberSinceYear}`,
      icon: `<circle cx="8" cy="8" r="5.5" stroke="${theme.accent}" stroke-width="1.35"/><path d="M8 5v3.2l2.2 1.3" stroke="${theme.accent}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>`,
    },
  ];

  const tileW = 162;
  const tileH = 88;
  const tileGap = 12;

  const kpiTilesSvg = kpis
    .map((kpi, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 30 + col * (tileW + tileGap);
      const y = 82 + row * (tileH + tileGap);

      return `
    <g transform="translate(${x}, ${y})">
      <rect width="${tileW}" height="${tileH}" rx="9" fill="${theme.surface}" stroke="${theme.surfaceBorder}" stroke-width="1"/>
      <g transform="translate(13, 12)">${kpi.icon}</g>
      <text x="34" y="24" fill="${theme.textMuted}" font-family="${mono}" font-size="10" font-weight="600" letter-spacing="0.6">${escapeXml(kpi.label)}</text>
      <text x="14" y="56" fill="${theme.textPrimary}" font-family="${sans}" font-size="25" font-weight="700" letter-spacing="-0.5">${escapeXml(kpi.value)}</text>
      <text x="14" y="75" fill="${theme.textMuted}" font-family="${sans}" font-size="11" font-weight="400">${escapeXml(kpi.sub)}</text>
    </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="314" viewBox="0 0 880 314" fill="none" role="img" aria-label="${escapeXml(`GitHub Metrics & Language Distribution for ${metrics.login}`)}">
  <defs>
    <linearGradient id="${uid}-bg" x1="0" y1="0" x2="880" y2="314" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${theme.bgStart}"/>
      <stop offset="100%" stop-color="${theme.bgEnd}"/>
    </linearGradient>
    <clipPath id="${uid}-outer-clip">
      <rect x="0.5" y="0.5" width="879" height="313" rx="12"/>
    </clipPath>
    <clipPath id="${uid}-bar-clip">
      <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="5.5"/>
    </clipPath>
  </defs>

  <g clip-path="url(#${uid}-outer-clip)">
    <rect width="880" height="314" fill="url(#${uid}-bg)"/>

    <!-- Header bar -->
    <g transform="translate(30, 26)">
      <circle cx="4" cy="6" r="3.5" fill="${theme.accent}"/>
      <text x="16" y="10" font-family="${sans}" font-size="14"><tspan fill="${theme.textPrimary}" font-weight="600">GitHub Engineering Metrics</tspan><tspan fill="${theme.textMuted}" font-size="12" font-weight="400">&#160;&#160;·&#160;&#160;Owned non-fork repositories</tspan></text>
    </g>

    <!-- Header right pill -->
    <g transform="translate(716, 20)">
      <rect width="134" height="24" rx="12" fill="${theme.accentPillBg}" stroke="${theme.accentPillBorder}" stroke-width="1"/>
      <text x="67" y="15.5" text-anchor="middle" fill="${theme.accentPillText}" font-family="${mono}" font-size="10.5" font-weight="600">PUBLIC + PRIVATE</text>
    </g>

    <!-- Header divider -->
    <line x1="30" y1="60" x2="850" y2="60" stroke="${theme.divider}" stroke-width="1"/>

    <!-- Left column: 2x2 KPI bento grid -->
    ${kpiTilesSvg}

    <!-- Vertical column divider -->
    <line x1="386" y1="82" x2="386" y2="270" stroke="${theme.divider}" stroke-width="1"/>

    <!-- Right column: Language distribution -->
    <text x="${barX}" y="93" fill="${theme.textMuted}" font-family="${mono}" font-size="10.5" font-weight="600" letter-spacing="0.8">TOP LANGUAGES BY CODE VOLUME</text>
    <text x="${barX + barWidth}" y="93" text-anchor="end" fill="${theme.textMuted}" font-family="${mono}" font-size="10.5" font-weight="500">${escapeXml(`${formatBytes(metrics.totalBytes)} total`)}</text>

    <!-- Stacked bar background + segments -->
    <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="5.5" fill="${theme.trackBg}"/>
    <g clip-path="url(#${uid}-bar-clip)">
      ${barSegmentsSvg}
    </g>

    <!-- 2-column language breakdown -->
    ${legendItemsSvg}

    <!-- Footer divider & privacy note -->
    <line x1="30" y1="286" x2="850" y2="286" stroke="${theme.divider}" stroke-width="1"/>
    <text x="30" y="303" fill="${theme.textMuted}" font-family="${mono}" font-size="10">Aggregated via GitHub GraphQL API · Private repository names are never exposed</text>
    <text x="850" y="303" text-anchor="end" fill="${theme.textMuted}" font-family="${mono}" font-size="10">${escapeXml(`${metrics.login}/${metrics.login}`)}</text>
  </g>

  <!-- Crisp outer border -->
  <rect x="0.5" y="0.5" width="879" height="313" rx="12" stroke="${theme.outerBorder}" stroke-width="1"/>
</svg>
`;
}

async function main() {
  const metrics = await fetchGitHubMetrics();

  mkdirSync(ASSETS_DIR, { recursive: true });

  const outputs = [
    ["banner-dark.svg", renderBannerSvg(THEMES.dark)],
    ["banner-light.svg", renderBannerSvg(THEMES.light)],
    ["metrics-dark.svg", renderMetricsSvg(THEMES.dark, metrics)],
    ["metrics-light.svg", renderMetricsSvg(THEMES.light, metrics)],
  ];

  for (const [filename, content] of outputs) {
    writeFileSync(resolve(ASSETS_DIR, filename), content, "utf8");
  }

  // Print aggregate summary only (no private repository names exist in memory)
  const topPreview = metrics.languages
    .slice(0, 6)
    .map((l) => `${l.name} ${((l.bytes / metrics.totalBytes) * 100).toFixed(1)}%`)
    .join(", ");

  console.log(
    `Generated ${outputs.length} SVGs in assets/ for @${metrics.login}: ` +
      `${metrics.totalRepos} owned non-fork repos (${metrics.publicRepos} public, ${metrics.privateRepos} private), ` +
      `${metrics.allTimeContributions} all-time contributions, ` +
      `${metrics.languageCount} languages (${topPreview}).`
  );
}

main().catch((error) => {
  console.error("Failed to generate profile SVGs:", error.message || error);
  process.exit(1);
});
