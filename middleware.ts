import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isPublicRoute = pathname === "/" || pathname === "/public" || pathname.startsWith("/public/");
  const isPublicApiRoute = pathname === "/api/public" || pathname.startsWith("/api/public/");
  const isPublicCrawlerFile = pathname === "/ads.txt" || pathname === "/robots.txt" || pathname === "/sitemap.xml";
  const cronProtectedRoutes = new Set([
    "/api/admin/sports/import",
    "/api/admin/sports/sync",
    "/api/admin/sports/sync-season",
    "/api/admin/sports/scheduled-sync",
    "/api/admin/sports/pending-players",
    "/api/admin/own-ratings/recalculate-round",
    "/api/admin/own-ratings/retry",
  ]);
  const cronSecret = process.env.CRON_SECRET;
  const isAuthorizedCronRoute = Boolean(
    cronSecret && cronProtectedRoutes.has(pathname)
      && request.headers.get("authorization") === `Bearer ${cronSecret}`,
  );

  // Public pages do not need a Supabase auth round trip on every navigation.
  if (isPublicRoute || isPublicApiRoute || isPublicCrawlerFile || isAuthorizedCronRoute) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !supabaseKey) {
    return NextResponse.json(
      { error: "Falta configurar la conexión pública con Supabase." },
      { status: 500 },
    );
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          response = NextResponse.next({ request });

          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isLoginPage = pathname === "/login";
  const isPublicFile = pathname.startsWith("/_next/") || pathname === "/favicon.ico";

  if (!isPublicFile && !user && !isLoginPage) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "La sesión ha expirado o el usuario no está autenticado." },
        { status: 401 },
      );
    }

    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (user && isLoginPage) {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/admin";
    homeUrl.search = "";
    return NextResponse.redirect(homeUrl);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
