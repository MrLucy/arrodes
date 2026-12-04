import { type LucideIcon } from "lucide-react";
import { NavLink } from "react-router";

type SidebarRowProps = {
  icon: LucideIcon;
  children: string;
  to: string;
};

const rowClassName =
  "group/row relative flex min-h-8 w-full items-center gap-2.5 rounded-md border border-transparent px-2.5 text-left text-sm/5 text-muted-foreground aria-[current=page]:border-sidebar-border aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground aria-[current=page]:before:absolute aria-[current=page]:before:inset-y-1.5 aria-[current=page]:before:left-0 aria-[current=page]:before:w-0.5 aria-[current=page]:before:rounded-full aria-[current=page]:before:bg-secondary-ink";

const interactiveClassName = `${rowClassName} cursor-pointer hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sidebar-ring`;

export function SidebarRow({ icon: Icon, children, to }: SidebarRowProps) {
  return (
    <li>
      <NavLink className={interactiveClassName} end title={children} to={to}>
        <Icon
          aria-hidden="true"
          className="size-4 shrink-0 stroke-[1.75] text-muted-foreground group-aria-[current=page]/row:text-sidebar-accent-foreground"
        />
        <span className="sr-only sm:not-sr-only sm:truncate">{children}</span>
      </NavLink>
    </li>
  );
}
