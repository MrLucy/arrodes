import { type ReactNode } from "react";

export function SettingsPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2 border-b border-border pb-5">
        <h1 className="text-headline">{title}</h1>
        <p className="text-sm/5 text-muted-foreground">{description}</p>
      </header>
      {children}
    </div>
  );
}
