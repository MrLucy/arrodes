# Arrodes

Tauri v2 桌面应用骨架，使用 React、TypeScript、Vite、Tailwind CSS v4 和基于 Base UI 的 shadcn/ui。

## 本地开发

使用 Node.js 22.22+（22.x）或 24+、Rust 和当前平台所需的 [Tauri 构建依赖](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run tauri dev
```

`npm run dev` 启动浏览器预览，`npm run tauri build` 构建桌面安装包。

## 目录

- `src/router/index.ts` 定义 Hash 路由。页面路径保存在 URL 的 `#` 后，桌面包刷新时仍从同一个 HTML 入口加载。
- `src/layout/index.tsx` 提供公共布局，使用 `Outlet` 渲染当前路由。
- `src/pages/<页面名>/index.tsx` 存放页面组件，例如 `src/pages/assistant/index.tsx`。
- `src/components/ui/` 存放 shadcn/ui 组件。执行 `npx shadcn@latest add <组件名>` 添加组件。
- `src-tauri/tauri.conf.json` 定义原生窗口。macOS 使用透明标题栏覆盖内容，保留系统红黄绿按钮和窗口阴影。可拖动窗口顶部的留白区域。

## 代码检查

```sh
npm run check
npm run lint:fix
npm run format
```

`check` 检查类型、ESLint、Stylelint 和 Prettier。ESLint 将 import 按副作用导入、Node 内置模块、第三方包、`@/` 别名和相对路径分组。Prettier 统一双引号和分号。

用 VS Code 打开项目根目录并安装推荐扩展后，保存会运行 Prettier，并应用 ESLint 的 import 排序和 Stylelint 的自动修复。
