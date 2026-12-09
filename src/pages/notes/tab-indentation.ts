import { Extension } from "@tiptap/core";

/**
 * 笔记里的 Tab / Shift-Tab 语义：
 *
 * - 代码块：缩进 / 反缩进（交给 CodeBlockLowlight 的 tabIndentation 处理）
 * - 列表项：升降列表层级
 * - 其它块：吞掉按键，光标留在正文里
 *
 * 浏览器默认会把 Tab 当成焦点切换键，光标一离开编辑器看起来就像「消失」了，
 * 所以这里在编辑器内部接管它；键盘用户按 Escape 可以退出编辑器。
 */
export const TabIndentation = Extension.create({
  name: "tabIndentation",

  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        if (editor.isActive("codeBlock")) return false;
        if (!editor.can().sinkListItem("listItem")) return true;
        return editor.commands.sinkListItem("listItem");
      },

      "Shift-Tab": ({ editor }) => {
        if (editor.isActive("codeBlock")) return false;
        if (!editor.can().liftListItem("listItem")) return true;
        return editor.commands.liftListItem("listItem");
      },

      Escape: ({ editor }) => {
        // 输入法组词中的 Escape 交给输入法处理。
        if (editor.view.composing) return false;
        editor.commands.blur();
        return true;
      },
    };
  },
});
