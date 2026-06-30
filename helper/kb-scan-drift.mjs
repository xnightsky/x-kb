#!/usr/bin/env node
/**
 * @file kb-scan-drift.mjs — KB 文档死路径侦察（kb-curate scan 子模式的确定性入口）。
 * @module skills-def/kb/helper/kb-scan-drift
 *
 * 用法: node skills-def/kb/helper/kb-scan-drift.mjs [--json]
 *
 * 定位：scan 子模式的「跑确定性侦察」一步。只做**一件能证伪的死事实**——
 * 结构文档正文引用的仓内路径是否存在（脏链 / 挂已删包）。只读、不判语义、不判启发式。
 *
 * 砍删史（2026-06-11）：原「五项检查」里另四项——孤儿(substring 猜入链)、超龄无状态(与
 * kb-check-consistency 的 status 检查重复 + 武断 90d 阈值)、结构耦合差集(substring 猜"漏写"、
 * 代码自承误报率高)、行数预警(武断阈值)——都是「披着检查皮的启发式/判断」，确定性脚本不该
 * 假装能判，已摘干净。那类判断（孤儿/陈旧/漏写/语义冗余）归 scan 子模式 Agent 的语义抽查 +
 * kb-doctor deep-check；其行为验收走 .recall 召回评测，不是单元测试。
 *
 * @behavior 退出码契约
 *   Given 跑完死路径检查（无论是否有候选）；When 脚本未崩溃；Then 恒 exit 0。
 *   侦察不是 CI gate——发现候选是常态不是失败。
 *
 * @behavior --json 契约
 *   Given 传 --json；When 跑完；Then stdout 仅一个 JSON 对象 {candidates:[...], summary:{...}}，无其它行。
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { repoRoot } from "./kb-manifest.mjs";

const jsonMode = process.argv.includes("--json");

// 仓内路径前缀白名单：只把这些前缀开头的 token 当「仓内路径」做存在性校验，
// 避免把 @pkg/ 别名、URL、外部包名误判成死路径。
const REPO_PATH_PREFIXES = [
	"docs/",
	"src/",
	"packages/",
	"skills-def/",
	"scripts/",
	".claude/",
	".agents/",
];

/** @type {Array<{object:string, kind:string, issue:string, evidence:string, gradient:string}>} */
const candidates = [];
function add(object, kind, issue, evidence, gradient) {
	candidates.push({ object, kind, issue, evidence, gradient });
}

/** 递归收集目录下全部 .md 文件的仓库相对路径。 @returns {string[]} */
function walkMd(dir) {
	const out = [];
	if (!existsSync(dir)) return out;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
			out.push(...walkMd(full));
		} else if (entry.name.endsWith(".md")) {
			out.push(relative(repoRoot, full).split("\\").join("/"));
		}
	}
	return out;
}

// ── 死路径（确定性·抓"写错"型：脏链 / 挂已删包）─────────────────────────────
// 范围只取**对代码库做账实断言的结构文档**——architecture/guides/roadmap：
//   plans/research 是时点决策/调研（ADR immutable、允许滞后、常用包内简写路径，从仓根解析必假），
//   AGENTS*.md 路径多为示例/反向引用/教学性提及（非账实断言）——均排除，避免误报。
// token 来源：反引号里仓库根相对路径 + markdown 链接目标（根相对，或 ./ ../ 解析后仍落仓内已知区）。
// 跳过：@pkg 别名 / http(s)·mailto URL / glob·${var} 模式 / <metavar>·YYYY-MM-DD 占位 / 纯 #anchor。
const allDocs = walkMd(join(repoRoot, "docs"));
const liveDocs = allDocs.filter((d) =>
	/^docs\/(architecture|guides|roadmap)\//.test(d),
);

const sanitize = (raw) => {
	let ref = raw.split("#")[0].trim();
	if (!ref) return null;
	if (/^https?:|^mailto:|^@/.test(ref)) return null; // URL / @pkg 别名
	if (/[*?{}]|\$\{/.test(ref)) return null; // glob / 模板变量
	if (/[<>]/.test(ref)) return null; // <metavar> 模板占位
	if (/YYYY|MM-DD|<topic>|<name>|<case>/.test(ref)) return null; // 日期/名称占位符
	if (ref.endsWith("/")) ref = ref.slice(0, -1);
	return ref || null;
};

for (const relPath of liveDocs) {
	const body = readFileSync(join(repoRoot, relPath), "utf-8");
	const hits = []; // {ref, target}
	for (const m of body.matchAll(/`([^`\n]+)`/g)) {
		const ref = sanitize(m[1]);
		if (ref && REPO_PATH_PREFIXES.some((p) => ref.startsWith(p)))
			hits.push({ ref, target: join(repoRoot, ref) });
	}
	for (const m of body.matchAll(/\]\(([^)\s]+)\)/g)) {
		const ref = sanitize(m[1]);
		if (!ref) continue;
		if (REPO_PATH_PREFIXES.some((p) => ref.startsWith(p))) {
			hits.push({ ref, target: join(repoRoot, ref) });
		} else if (ref.startsWith("./") || ref.startsWith("../")) {
			const target = join(repoRoot, dirname(relPath), ref);
			const back = relative(repoRoot, target).split("\\").join("/");
			if (REPO_PATH_PREFIXES.some((p) => back.startsWith(p)))
				hits.push({ ref, target });
		}
	}
	for (const { ref, target } of hits) {
		if (!existsSync(target)) {
			const shown = relative(repoRoot, target).split("\\").join("/");
			add(
				relPath,
				"架构/guides",
				`引用了不存在的仓内路径: ${shown}`,
				`\`${ref}\``,
				"修复（修链）或 标 stale",
			);
		}
	}
}

// ── 输出 ─────────────────────────────────────────────────────────────
const summary = { total: candidates.length };

if (jsonMode) {
	process.stdout.write(`${JSON.stringify({ candidates, summary }, null, 2)}\n`);
} else {
	console.log(
		"**[kb-scan-drift]** 死路径侦察候选清单（只读 · 喂给 propose · 语义/启发式判断不在脚本内）",
	);
	console.log("");
	if (candidates.length === 0) {
		console.log("✓ 无死路径候选。");
	} else {
		for (const c of candidates) {
			console.log(`- ${c.object}`);
			console.log(`  分型: ${c.kind} | 疑似: ${c.issue}`);
			console.log(`  证据: ${c.evidence} | 建议梯度: ${c.gradient}`);
		}
	}
	console.log("");
	console.log(`候选合计: ${summary.total}`);
	console.log(
		"—— scan 产物，propose/execute 仍需人批；孤儿/陈旧/漏写/语义冗余归 Agent 抽查 + kb-doctor deep-check。",
	);
}

process.exit(0);
