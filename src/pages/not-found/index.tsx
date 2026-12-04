import { Link } from "react-router";

import { buttonVariants } from "@/components/ui/button";

export function NotFoundPage() {
  return (
    <section className="flex min-h-full flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-headline">页面不存在</h1>
      <Link to="/" replace className={buttonVariants()}>
        返回首页
      </Link>
    </section>
  );
}
