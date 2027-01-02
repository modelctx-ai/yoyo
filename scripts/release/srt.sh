#!/bin/bash
# 组装安装包里的沙箱程序 srt（npm 上的 @anthropic-ai/sandbox-runtime）：按 yoyo 的锁文件平铺成真目录 $1，
# 启动脚本在 $1/bin/srt，把 $1/bin 放进 PATH 就能用。跑之前 yoyo 要已经 `pnpm install`。
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
out="$1"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

(cd "$root" && pnpm --filter @yoyo/srt-release deploy --prod --legacy --config.node-linker=hoisted "$work/srt")
# 平铺时工作区里别的包的依赖也会跟着进来，只留 srt 用得到的
node - "$work/srt/node_modules" @anthropic-ai/sandbox-runtime <<'EOF'
const { existsSync, readFileSync, readdirSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const [modules, entry] = process.argv.slice(2);
const keep = new Set();
const visit = (dir) => {
  for (const name of Object.keys(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies ?? {})) {
    const nested = join(dir, "node_modules", name);
    if (existsSync(nested)) visit(nested);
    else if (!keep.has(name)) {
      keep.add(name);
      visit(join(modules, name));
    }
  }
};
keep.add(entry);
visit(join(modules, entry));
const names = readdirSync(modules).flatMap((name) =>
  name.startsWith("@") ? readdirSync(join(modules, name)).map((sub) => `${name}/${sub}`) : [name],
);
for (const name of names) if (!keep.has(name)) rmSync(join(modules, name), { recursive: true });
EOF
# .bin 里是指来指去的链接
find "$work/srt" -name .bin -type d -prune -exec rm -rf {} +
srt="$work/srt/node_modules/@anthropic-ai/sandbox-runtime"
# Windows 和 Linux 才用的原生程序，macOS 的包里用不着
if [ "$(uname -s)" = Darwin ]; then rm -rf "$srt/vendor/srt-win" "$srt/vendor/seccomp"; fi
find "$work/srt" -type d -empty -delete
links="$(find "$work/srt" -type l)"
if [ -n "$links" ]; then
  echo "srt 里还有符号链接：" >&2
  echo "$links" >&2
  exit 1
fi

rm -rf "$out"
mkdir -p "$out/bin"
mv "$work/srt/node_modules" "$out/node_modules"
cat >"$out/bin/srt" <<'EOF'
#!/bin/bash
# 沙箱程序 srt。安装包里用旁边带的 Node，别处用 PATH 上的。
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
node="$dir/../node/bin/node"
[ -x "$node" ] || node=node
exec "$node" "$dir/node_modules/@anthropic-ai/sandbox-runtime/dist/cli.js" "$@"
EOF
chmod 755 "$out/bin/srt"
"$out/bin/srt" --version
