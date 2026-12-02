import { BookOpen, ClipboardCheck, ListChecks, RotateCcw, SquareTerminal, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { NextStep } from "@/lib/next-step";
import { pct } from "@/lib/readiness";
import { reviewMinutes } from "@/lib/review";
import { cn } from "@/lib/utils";
import { lessonPath } from "@/server/catalog";
import { buttonVariants } from "./ui/button";

interface StepView {
  icon: LucideIcon;
  /** What kind of step it is, shown above the title. */
  label: string;
  title: string;
  reason: string;
  href: string;
  action: string;
  /** The same step as one short link, when it is offered as another option. */
  short: string;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function view(step: NextStep): StepView {
  switch (step.kind) {
    case "pick-focus":
      return {
        icon: BookOpen,
        label: "Get started",
        title: "Pick a cert to focus on",
        reason: "Your next steps follow the cert you focus on. You can change it any time.",
        href: "/certs",
        action: "Choose a focus cert",
        short: "Choose a focus cert",
      };
    case "thin-content":
      return {
        icon: BookOpen,
        label: "Explore",
        title: `Explore the ${step.cert} curriculum`,
        reason: `Lessons and questions for ${step.cert} are still coming. Read the official competencies and their linked docs meanwhile.`,
        href: `/certs/${step.cert.toLowerCase()}`,
        action: `Open ${step.cert}`,
        short: `Open ${step.cert}`,
      };
    case "review": {
      const minutes = plural(reviewMinutes(step.due), "minute");
      return {
        icon: RotateCcw,
        label: "Review",
        title: `Review ${plural(step.due, "question")} due today`,
        reason: `Questions you missed are back on schedule. Clearing them takes about ${minutes} and keeps what you learned from fading.`,
        href: "/review",
        action: `Review now · ${minutes}`,
        short: `Review ${plural(step.due, "due question")}`,
      };
    }
    case "lesson":
      return {
        icon: BookOpen,
        label: "Lesson",
        title: step.lesson.title,
        reason:
          step.position === 1
            ? `The first of ${plural(step.total, "lesson")} in the ${step.cert} course${step.domain ? `, on ${step.domain.name}` : ""}.`
            : `Lesson ${step.position} of ${step.total} in the ${step.cert} course${step.domain ? `, on ${step.domain.name} (${step.domain.weight}% of the exam)` : ""}.`,
        href: lessonPath({ id: step.lesson.id, certCode: step.cert }),
        action: `${step.position === 1 ? "Start" : "Continue with"} lesson · ${step.lesson.minutes} min`,
        short: `Lesson: ${step.lesson.title}`,
      };
    case "quiz": {
      const n = Math.min(5, step.questions);
      const share = `${step.domain.name} is ${step.domain.weight}% of ${step.cert}`;
      return {
        icon: ListChecks,
        label: "Questions",
        title: `Practise ${step.domain.name}`,
        reason:
          step.domain.answers === 0
            ? `${share}, and you have not practised it yet.`
            : step.why === "weak"
              ? `${share}, and you are at ${pct(step.domain.mastery)}% mastery there. A few questions now help more than a new lesson.`
              : `${share}, and your weakest heavy domain at ${pct(step.domain.mastery)}% mastery.`,
        href: `/practice?cert=${step.cert}&domains=${step.domain.key}`,
        action: `Practise ${plural(n, "question")}`,
        short: `${plural(n, "question")} on ${step.domain.name}`,
      };
    }
    case "lab":
      return {
        icon: SquareTerminal,
        label: "Lab",
        title: step.lab.title,
        reason: step.lab.tried
          ? `You started this ${step.cert} lab and have not solved every task yet. Finishing it counts double toward readiness.`
          : `You have read the lesson behind this ${step.cert} lab. Doing it in a real cluster is what makes it stick, and it counts double toward readiness.`,
        href: `/labs/${step.lab.id}`,
        action: `${step.lab.tried ? "Try the lab again" : "Open the lab"} · ${step.lab.minutes} min`,
        short: `Lab: ${step.lab.title}`,
      };
    case "mock":
      return {
        icon: ClipboardCheck,
        label: "Mock exam",
        title: step.mock.title,
        reason:
          step.why === "ready"
            ? `Your ${step.cert} readiness is high enough to test under exam conditions. A mock shows what is left before you book.`
            : `You have finished the ${step.cert} lessons. A mock exam shows which domains still need work.`,
        href: step.mock.href,
        action: `Open the mock exam · ${step.mock.minutes} min`,
        short: `Mock exam: ${step.mock.title}`,
      };
  }
}

/** The recommended next step with its reason, and up to two other things worth doing instead. */
export function NextStepCard({ steps }: { steps: NextStep[] }) {
  const [first, ...rest] = steps;
  if (!first) return null;
  const main = view(first);
  const others = rest.slice(0, 2).map(view);
  const Icon = main.icon;
  return (
    <section aria-labelledby="next-step" className="flex flex-col gap-3 rounded-lg border-2 border-primary bg-card p-6">
      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
        <Icon aria-hidden="true" className="size-4" />
        <span id="next-step">Next step</span>
        <span aria-hidden="true">·</span>
        <span>{main.label}</span>
      </p>
      <h2 className="text-[22px] font-semibold">{main.title}</h2>
      <p className="text-[15px] text-muted-foreground">{main.reason}</p>
      <div className="mt-1">
        <Link href={main.href} className={cn(buttonVariants(), "h-auto min-h-10 max-w-full whitespace-normal py-1.5 text-left")}>
          {main.action}
        </Link>
      </div>
      {others.length > 0 ? (
        <div className="mt-2 border-t pt-3">
          <p id="next-step-others" className="text-[13px] text-muted-foreground">
            Or do one of these instead
          </p>
          <ul aria-labelledby="next-step-others" className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {others.map((o) => (
              <li key={o.href} className="min-w-0">
                <Link href={o.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-auto min-h-9 max-w-full justify-start whitespace-normal py-1.5 text-left")}>
                  <o.icon aria-hidden="true" />
                  {o.short}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
