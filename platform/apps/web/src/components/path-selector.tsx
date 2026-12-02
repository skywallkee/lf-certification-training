import Link from "next/link";
import { setPathViewAction } from "@/app/actions/study";
import { KUBESTRONAUT, PATH_VIEWS, type PathView } from "@/lib/path";
import { cn } from "@/lib/utils";

const option = "flex min-h-11 flex-1 flex-col items-center justify-center rounded-md px-4 py-1.5 text-center text-sm font-semibold no-underline transition-colors sm:flex-none";
const on = "bg-primary text-primary-foreground hover:text-primary-foreground";
const off = "text-foreground hover:bg-muted hover:text-foreground";

/**
 * Kubestronaut or Golden Kubestronaut: which certs the Certifications list shows. Signed-in learners save the choice
 * as their goal (`remember`); visitors switch with a link.
 */
export function PathSelector({ view, total, remember }: { view: PathView; total: number; remember: boolean }) {
  const count = (v: PathView) => (v === "kubestronaut" ? `${KUBESTRONAUT.length} exams` : `All ${total} exams`);
  const body = (v: PathView, name: string) => (
    <>
      <span>{name}</span>
      <span className={cn("text-xs font-normal", v === view ? "text-primary-foreground" : "text-muted-foreground")}>{count(v)}</span>
    </>
  );
  const frame = "inline-flex w-full gap-1 rounded-lg border bg-card p-1 sm:w-auto";
  if (!remember) {
    return (
      <nav aria-label="Title to aim for" className={frame}>
        {PATH_VIEWS.map(({ view: v, name }) => (
          <Link key={v} href={v === "golden" ? "/certs" : `/certs?view=${v}`} aria-current={v === view ? "true" : undefined} className={cn(option, v === view ? on : off)}>
            {body(v, name)}
          </Link>
        ))}
      </nav>
    );
  }
  return (
    <form action={setPathViewAction} role="group" aria-label="Title to aim for" className={frame}>
      {PATH_VIEWS.map(({ view: v, name }) => (
        <button key={v} type="submit" name="view" value={v} aria-pressed={v === view} className={cn(option, v === view ? on : off)}>
          {body(v, name)}
        </button>
      ))}
    </form>
  );
}
