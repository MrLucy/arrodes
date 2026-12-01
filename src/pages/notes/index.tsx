export function NotesPage() {
  return (
    <main
      aria-labelledby="notes-title"
      className="flex h-dvh min-w-0 flex-col bg-background"
    >
      <header className="media-page-header shrink-0" data-tauri-drag-region>
        <h1 className="shrink-0 whitespace-nowrap" id="notes-title">
          笔记
        </h1>
      </header>
      <div className="flex min-h-0 flex-1 flex-col" />
    </main>
  );
}
