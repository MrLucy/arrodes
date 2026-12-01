import { Link } from "react-router";

import { buttonVariants } from "@/components/ui/button";

export function NotFoundPage() {
  return (
    <section className="flex flex-col items-center gap-4 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">页面不存在</h1>
      <Link to="/" replace className={buttonVariants()}>
        返回首页
      </Link>
    </section>
  );
}
