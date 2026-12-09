/** highlight.js 的单个语言语法按路径导入时缺少类型定义，这里补一份。 */
declare module "highlight.js/lib/languages/*" {
  import type { LanguageFn } from "highlight.js";

  const language: LanguageFn;
  export default language;
}
