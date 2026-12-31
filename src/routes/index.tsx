import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Megaphone,
  Newspaper,
  Pause,
  Phone,
  Play,
  UserRound,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SCHOOL_ROUTES, seo, useActiveIntake, useMedia, useSchools, useSetting } from "@/lib/site";
import {
  CardGridSkeleton,
  EmptyState,
  HomepageMedia,
  Partners,
  SectionTitle,
} from "@/components/site/common";

export const Route = createFileRoute("/")({
  head: () => {
    const pageHead = seo(
      "Profia Institute | TVET College & KASNEB Centre, Homa Bay",
      "Explore CPA, KASNEB, TVET, ICT, business, hospitality and technical training at Profia Institute in Homa Bay, Kenya. Apply online or contact admissions.",
      "/",
    );
    return {
      ...pageHead,
    };
  },
  component: Home,
});

function Home() {
  type WebSettings = {
    enabled: boolean;
    badge?: string;
    title?: string;
    cta?: string;
    image?: string;
  };
  const activeIntake = useActiveIntake();
  const heroMedia = useMedia("hero");
  const [slideIndex, setSlideIndex] = useState(0);
  const [carouselPaused, setCarouselPaused] = useState(false);
  const [carouselHovered, setCarouselHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const hero = useSetting("content.hero", {
    title: "Become a Certified Public Accountant at Profia Institute",
    cta: "Apply now",
  });
  const about = useSetting<{ intro?: string }>("content.about", {});
  const web = useSetting<WebSettings>("content.webdev", { enabled: true });
  const stats = useSetting<{ items: { value: string; label: string }[] }>("stats", { items: [] });
  const slides = heroMedia.data ?? [];
  const currentSlide = slides.length ? slides[slideIndex % slides.length] : undefined;
  const intakeDescription =
    [
      activeIntake.data?.start_date
        ? `Starts ${new Date(`${activeIntake.data.start_date}T00:00:00`).toLocaleDateString("en-KE", { dateStyle: "medium" })}`
        : null,
      activeIntake.data?.application_deadline
        ? `Apply by ${new Date(`${activeIntake.data.application_deadline}T00:00:00`).toLocaleDateString("en-KE", { dateStyle: "medium" })}`
        : null,
    ]
      .filter((detail): detail is string => Boolean(detail))
      .join(" · ") ||
    activeIntake.data?.notes ||
    (activeIntake.data
      ? "Applications are open for the upcoming intake."
      : activeIntake.isError
        ? "Admissions details are temporarily unavailable."
        : "Check current application dates and how to get started.");
  const heroLinks = [
    {
      to: "/academics",
      title: "Explore programmes",
      detail: "Business, ICT, hospitality and technical training.",
      icon: GraduationCap,
    },
    {
      to: "/admission",
      title: activeIntake.data?.name ?? "Admissions",
      detail: intakeDescription,
      icon: CalendarDays,
    },
    {
      to: "/contact",
      title: "Talk to admissions",
      detail: "Get help choosing the right next step.",
      icon: Phone,
    },
  ] as const;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setReducedMotion(preference.matches);
    updatePreference();
    preference.addEventListener("change", updatePreference);
    return () => preference.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    if (slides.length < 2 || carouselPaused || carouselHovered || reducedMotion) return;
    const interval = window.setInterval(() => {
      setSlideIndex((index) => (index + 1) % slides.length);
    }, 6500);
    return () => window.clearInterval(interval);
  }, [carouselHovered, carouselPaused, reducedMotion, slides.length]);

  useEffect(() => {
    setSlideIndex((index) => Math.min(index, Math.max(0, slides.length - 1)));
  }, [slides.length]);

  return (
    <div className="homepage-motion">
      <AnnouncementStrip />

      <section
        className="relative isolate overflow-hidden bg-brand-deep text-brand-foreground"
        onMouseEnter={() => setCarouselHovered(true)}
        onMouseLeave={() => setCarouselHovered(false)}
        role="region"
        aria-label="Featured stories"
        aria-roledescription={slides.length > 1 ? "carousel" : undefined}
      >
        {slides.map((slide, index) => (
          <img
            key={slide.id}
            src={slide.url}
            alt={index === slideIndex ? slide.alt || "Profia Institute students and community" : ""}
            aria-hidden={index !== slideIndex}
            className={`absolute inset-0 -z-20 h-full w-full object-cover object-center transition-opacity duration-700 ${
              index === slideIndex ? "opacity-100" : "opacity-0"
            }`}
            loading="eager"
            fetchPriority={index === slideIndex ? "high" : "low"}
            decoding="async"
          />
        ))}
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-black/60 via-slate-950/30 to-transparent" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/55 via-black/5 to-transparent" />
        <div className="container-site grid min-h-[42rem] grid-rows-[1fr_auto] gap-10 pt-12 sm:min-h-[40rem] sm:gap-12 sm:pt-14 lg:min-h-[39rem]">
          <div className="animate-fade-up flex flex-col justify-center py-6 lg:py-10">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary sm:text-sm">
              Welcome to Profia Institute · Homa Bay
            </p>
            {activeIntake.isError && (
              <p role="status" className="mt-4 text-sm text-white/85">
                Admissions details are temporarily unavailable.
              </p>
            )}
            {heroMedia.error && (
              <p role="status" className="mt-4 text-sm text-white/85">
                Hero images from Site Media are temporarily unavailable. Showing the branded
                background instead.
              </p>
            )}
            <h1 className="mt-5 max-w-6xl text-balance text-4xl font-bold uppercase leading-[1.04] tracking-tight text-white sm:text-6xl lg:text-6xl">
              <span aria-live="polite" aria-atomic="true">
                {currentSlide?.caption || hero.title}
              </span>
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-7 text-white/85 sm:text-lg sm:leading-8">
              Build practical skills, earn recognised qualifications and take your next step with a
              learning community rooted in Homa Bay.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to="/admission"
                search={{}}
                className="inline-flex items-center gap-2 rounded-sm bg-primary px-5 py-3 text-sm font-bold text-primary-foreground shadow-lg transition hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:text-base"
              >
                {hero.cta || "Apply now"} <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/academics"
                className="inline-flex items-center gap-2 rounded-sm border border-white/55 bg-white/5 px-5 py-3 text-sm font-semibold text-white transition hover:border-primary hover:bg-white/10 sm:text-base"
              >
                Explore programmes <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          <div className="grid border-t border-white/20 bg-black/45 backdrop-blur-sm md:grid-cols-3">
            {heroLinks.map(({ to, title, detail, icon: Icon }, index) => (
              <Link
                key={title}
                to={to}
                className={`group flex min-h-24 items-center gap-4 px-5 py-4 transition hover:bg-black/35 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-primary sm:px-6 ${
                  index > 0 ? "border-t border-white/15 md:border-l md:border-t-0" : ""
                }`}
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary transition group-hover:bg-primary group-hover:text-primary-foreground">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold uppercase tracking-[0.12em] text-white sm:text-sm">
                    {title}
                  </span>
                  <span className="mt-1 line-clamp-2 block text-xs leading-5 text-white/70">
                    {detail}
                  </span>
                </span>
                <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-primary transition-transform group-hover:translate-x-1" />
              </Link>
            ))}
          </div>
        </div>
        {slides.length > 1 && (
          <div className="container-site flex items-center gap-2 py-3">
            <button
              type="button"
              aria-label="Previous hero slide"
              onClick={() => setSlideIndex((index) => (index - 1 + slides.length) % slides.length)}
              className="flex h-9 w-9 items-center justify-center text-white transition hover:text-primary"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            {slides.map((slide, index) => (
              <button
                key={slide.id}
                type="button"
                aria-label={`Show hero slide ${index + 1}`}
                aria-current={slideIndex === index ? "true" : undefined}
                onClick={() => setSlideIndex(index)}
                className={`text-xs font-semibold transition ${slideIndex === index ? "text-primary" : "text-white/60 hover:text-white"}`}
              />
            ))}
            <button
              type="button"
              aria-label="Next hero slide"
              onClick={() => setSlideIndex((index) => (index + 1) % slides.length)}
              className="flex h-9 w-9 items-center justify-center text-white transition hover:text-primary"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label={carouselPaused ? "Play hero slideshow" : "Pause hero slideshow"}
              aria-pressed={carouselPaused}
              onClick={() => setCarouselPaused((paused) => !paused)}
              className="ml-auto flex h-9 w-9 items-center justify-center text-white transition hover:text-primary"
            >
              {carouselPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>
          </div>
        )}
      </section>

      <AcademicsGrid />
      <QuickLinks />
      <TaglineReveal />

      {stats.items?.length > 0 && (
        <section className="bg-background">
          <div className="container-site grid grid-cols-2 divide-x py-8 text-center sm:grid-cols-4">
            {stats.items.map((stat) => (
              <div key={stat.label} className="px-3 sm:px-4">
                <div className="text-3xl font-semibold text-primary sm:text-4xl">{stat.value}</div>
                <div className="mt-1 text-xs font-medium text-muted-foreground sm:text-sm">
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="container-site grid gap-8 py-16 sm:py-20 lg:grid-cols-[0.8fr_1.2fr] lg:items-center lg:gap-16">
        <div>
          <p className="eyebrow">Welcome to Profia</p>
          <h2 className="mt-3 text-3xl font-semibold leading-tight text-brand sm:text-4xl">
            A practical start to a brighter future.
          </h2>
        </div>
        <div>
          <p className="text-base leading-7 text-muted-foreground">
            {about.intro ||
              "Profia Institute is a TVET college and approved KASNEB examination centre in Homa Bay. Explore professional, business and technical courses, including current KASNEB programmes, and contact admissions for details."}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-6">
            <Link
              to="/about"
              className="inline-flex items-center gap-2 font-semibold text-brand underline decoration-brand/40 underline-offset-8"
            >
              About the Institute <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/academics"
              className="font-semibold text-brand underline decoration-brand/40 underline-offset-8"
            >
              Explore our schools
            </Link>
          </div>
        </div>
      </section>

      <Partners />
      <LatestNews />

      {/* WEB DEV */}
      {web.enabled && (
        <section className="py-16 sm:py-20">
          <div className="container-site grid items-center gap-10 bg-brand text-brand-foreground lg:grid-cols-2">
            <div className="py-8 sm:py-12">
              <span className="text-sm font-semibold uppercase tracking-[0.16em] text-primary">
                {web.badge}
              </span>
              <h2 className="mt-4 text-3xl font-bold sm:text-4xl">{web.title}</h2>
              <Link
                to="/admission"
                search={{}}
                className="mt-8 inline-flex items-center gap-2 text-lg font-semibold text-primary underline decoration-primary/50 underline-offset-8"
              >
                {web.cta || "Enroll Today"} <ArrowRight className="h-5 w-5" />
              </Link>
            </div>
            {web.image && (
              <img
                src={web.image}
                alt="Web development at Profia"
                loading="lazy"
                className="h-full max-h-96 w-full object-cover"
              />
            )}
          </div>
        </section>
      )}

      <HomepageMedia />
    </div>
  );
}

function AnnouncementStrip() {
  const { data, error } = useQuery({
    queryKey: ["home_announcements"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("announcements")
        .select("id,title,category,starts_at,ends_at")
        .eq("published", true)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const now = Date.now();
      return (data ?? [])
        .filter(
          (item) =>
            (!item.starts_at || new Date(item.starts_at).getTime() <= now) &&
            (!item.ends_at || new Date(item.ends_at).getTime() >= now),
        )
        .slice(0, 3);
    },
  });
  if (error)
    return (
      <div
        className="bg-muted/50 px-4 py-3 text-center text-sm text-muted-foreground"
        role="status"
      >
        Current notices are temporarily unavailable. Please check the announcements page later.
      </div>
    );
  if (!data?.length) return null;
  return (
    <div className="bg-brand-deep text-brand-foreground">
      <div className="container-site flex min-h-12 items-center gap-4 py-2.5">
        <span className="flex shrink-0 items-center gap-2 text-xs font-bold uppercase tracking-wider text-white sm:text-sm">
          <Megaphone className="h-4 w-4" /> Latest notices
        </span>
        <div
          className="flex min-w-0 flex-1 items-center gap-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="region"
          aria-label="Profia announcements"
        >
          {data.map((announcement) => (
            <Link
              key={announcement.id}
              to="/announcements"
              className="flex shrink-0 items-center gap-2 text-sm text-white/80 transition hover:text-primary"
            >
              <span className="max-w-[18rem] truncate">{announcement.title}</span>
            </Link>
          ))}
        </div>
        <Link
          to="/announcements"
          className="shrink-0 text-xs font-semibold text-primary underline-offset-4 hover:text-white hover:underline sm:text-sm"
        >
          All notices
        </Link>
      </div>
    </div>
  );
}

function QuickLinks() {
  const links = [
    {
      to: "/admission",
      label: "Join Profia",
      detail: "Start your application",
      icon: GraduationCap,
    },
    { to: "/academics", label: "Find a course", detail: "Explore our programmes", icon: Check },
    {
      to: "/student",
      label: "Student portal",
      detail: "Learning and student services",
      icon: UserRound,
      student: true,
    },
    {
      to: "/holiday-program",
      label: "Holiday program",
      detail: "General and kids training",
      icon: CalendarDays,
    },
    { to: "/contact", label: "Talk to us", detail: "Get help from admissions", icon: Phone },
  ];
  return (
    <section className="bg-white py-6 sm:py-8">
      <div className="container-site grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {links.map(({ to, label, detail, icon: Icon, student }) => (
          <Link
            key={label}
            to={to}
            {...(student ? { search: { course: undefined } } : {})}
            className="group flex min-h-20 items-center gap-3 border-b border-border/60 py-4 transition hover:text-primary sm:px-1"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center text-primary sm:h-10 sm:w-10">
              <Icon className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block whitespace-normal text-sm font-bold leading-tight text-brand sm:text-base">
                {label}
              </span>
              <span className="mt-1 block whitespace-normal text-[11px] leading-snug text-muted-foreground sm:text-xs">
                {detail}
              </span>
            </span>
            <ArrowRight className="ml-auto hidden h-4 w-4 shrink-0 text-primary transition-transform group-hover:translate-x-1 sm:block" />
          </Link>
        ))}
      </div>
    </section>
  );
}

function TaglineReveal() {
  const sectionRef = useRef<HTMLElement>(null);
  const [revealed, setRevealed] = useState(false);
  const words = "Practical learning. Recognised qualifications. A clear path forward.".split(" ");

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setRevealed(true);
          observer.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  return (
    <section ref={sectionRef} className="bg-cream py-16 sm:py-20">
      <div className="container-site">
        <p className="max-w-4xl text-balance text-4xl font-semibold leading-tight text-brand sm:text-5xl lg:text-6xl">
          {words.map((word, index) => (
            <span
              key={`${word}-${index}`}
              className={`mr-2 inline-block transition-[opacity,color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:!opacity-100 motion-reduce:transition-none ${
                revealed ? "text-brand opacity-100" : "text-brand/25 opacity-25"
              }`}
              style={{ transitionDelay: revealed ? `${index * 60}ms` : "0ms" }}
            >
              {word}
            </span>
          ))}
        </p>
      </div>
    </section>
  );
}

function AcademicsGrid() {
  const { data, isLoading } = useSchools();
  return (
    <section className="bg-background py-12 sm:py-16">
      <div className="container-site">
        <SectionTitle
          eyebrow="Learn with purpose"
          title="Find your programme"
          subtitle="Explore practical, career-focused training across Profia's schools."
        />
        {isLoading ? (
          <CardGridSkeleton n={5} />
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {data?.map((s) => (
              <Link
                key={s.id}
                to={SCHOOL_ROUTES[s.slug] ?? "/academics"}
                className="group overflow-hidden rounded-sm border border-border/70 bg-card shadow-sm transition hover:-translate-y-1 hover:shadow-lg"
              >
                {s.hero_image ? (
                  <img
                    src={s.hero_image}
                    alt={s.name}
                    loading="lazy"
                    className="h-48 w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-48 items-center justify-center bg-brand/5 text-primary">
                    <GraduationCap className="h-12 w-12" />
                  </div>
                )}
                <div className="p-5">
                  <h3 className="text-lg font-bold text-brand">{s.name}</h3>
                  {s.description && (
                    <p className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">
                      {s.description}
                    </p>
                  )}
                  <span className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-brand">
                    Explore school
                    <ArrowRight className="h-4 w-4 text-primary transition-transform group-hover:translate-x-1" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function LatestNews() {
  const { data, isLoading } = useQuery({
    queryKey: ["articles", "latest"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("articles")
        .select("id,slug,title,excerpt,featured_image,published_at")
        .or(
          `status.eq.published,and(status.eq.scheduled,published_at.lte.${new Date().toISOString()})`,
        )
        .order("published_at", { ascending: false })
        .limit(3);
      if (error) throw error;
      return data ?? [];
    },
  });
  return (
    <section className="py-16">
      <div className="container-site">
        <div className="mb-10 flex items-end justify-between gap-4">
          <SectionTitle eyebrow="News" title="Top News and Updates" />
          <Link
            to="/articles"
            className="mb-10 hidden items-center gap-1 font-semibold text-primary sm:flex"
          >
            View All <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        {isLoading ? (
          <CardGridSkeleton n={3} />
        ) : data?.length ? (
          <div className="grid gap-6 md:grid-cols-3">
            {data.map((a) => (
              <ArticleCard key={a.id} a={a} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Newspaper className="h-5 w-5" />}
            title="No news yet"
            text="Updates from Profia Institute will appear here soon."
          />
        )}
      </div>
    </section>
  );
}

export function ArticleCard({
  a,
}: {
  a: {
    slug: string;
    title: string;
    excerpt: string | null;
    featured_image: string | null;
    published_at: string | null;
  };
}) {
  return (
    <Link
      to="/articles/$slug"
      params={{ slug: a.slug }}
      className="group overflow-hidden border-b border-border bg-card"
    >
      <div className="aspect-video bg-muted">
        {a.featured_image && (
          <img
            src={a.featured_image}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
          />
        )}
        {!a.featured_image && (
          <span className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Newspaper aria-hidden="true" className="h-5 w-5" />
            Profia Institute news
          </span>
        )}
      </div>
      <div className="p-5">
        {a.published_at && (
          <div className="text-xs text-muted-foreground">
            {new Date(a.published_at).toLocaleDateString("en-KE", { dateStyle: "medium" })}
          </div>
        )}
        <h3 className="mt-1 font-bold text-brand group-hover:text-primary">{a.title}</h3>
        {a.excerpt && (
          <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{a.excerpt}</p>
        )}
      </div>
    </Link>
  );
}
