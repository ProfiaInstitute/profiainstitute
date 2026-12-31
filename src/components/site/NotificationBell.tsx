import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export function NotificationBell({
  userId,
  onNavigate,
}: {
  userId: string;
  onNavigate: (category: string) => void;
}) {
  const queryClient = useQueryClient();
  const [alertBusy, setAlertBusy] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const notificationsQuery = useQuery({
    queryKey: ["in-app-notifications", userId],
    refetchInterval: 20_000,
    queryFn: async () => {
      const [list, count] = await Promise.all([
        supabase
          .from("notifications")
          .select("id,title,body,category,read,created_at")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(10),
        supabase
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId)
          .eq("read", false),
      ]);
      if (list.error) throw list.error;
      if (count.error) throw count.error;
      return { items: list.data, unreadCount: count.count ?? 0 };
    },
  });
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;

  useEffect(() => {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) return;
    if (Notification.permission !== "granted") return;
    const channel = supabase
      .channel(`notifications:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const notification = payload.new as { title?: string; body?: string; category?: string };
          void navigator.serviceWorker.ready
            .then((registration) =>
              registration.showNotification(notification.title ?? "Profia notification", {
                body: notification.body ?? "You have a new notification.",
                icon: "/images/logo.png",
                badge: "/favicon.png",
                tag: notification.category ?? "profia",
                data: { url: "/" },
              }),
            )
            .catch((error: unknown) => {
              console.error("Could not show the notification:", error);
            });
          void queryClient.invalidateQueries({ queryKey: ["in-app-notifications", userId] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient, userId]);

  useEffect(() => {
    let active = true;
    if (
      !("serviceWorker" in navigator) ||
      !("Notification" in window) ||
      Notification.permission !== "granted"
    ) {
      setAlertsEnabled(false);
      return;
    }
    void navigator.serviceWorker.ready
      .then(async (registration) => {
        const subscription = await registration.pushManager.getSubscription();
        if (!subscription) return false;
        const { data, error } = await supabase
          .from("web_push_subscriptions")
          .select("id")
          .eq("user_id", userId)
          .eq("endpoint", subscription.endpoint)
          .maybeSingle();
        if (error) throw error;
        return !!data;
      })
      .then((enabled) => {
        if (active) setAlertsEnabled(enabled);
      })
      .catch((error: unknown) => {
        console.error("Could not check notification subscription:", error);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!("setAppBadge" in navigator)) return;
    const badgeUpdate =
      unreadCount > 0 ? navigator.setAppBadge(unreadCount) : navigator.clearAppBadge?.();
    void badgeUpdate?.catch((error: unknown) => {
      console.error("Could not update the application notification badge:", error);
    });
  }, [unreadCount]);

  async function enableAlerts() {
    setAlertBusy(true);
    try {
      if (!("Notification" in window) || !("serviceWorker" in navigator)) {
        throw new Error("This browser does not support notification alerts.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Notification permission was not granted.");
      const registration = await navigator.serviceWorker.ready;
      const { data, error } = await supabase.functions.invoke("newsletters", {
        body: { action: "push-public-key" },
      });
      if (error) throw error;
      if (!data?.success || typeof data.publicKey !== "string") {
        throw new Error(data?.error ?? "Push notifications are not configured.");
      }
      const existingSubscription = await registration.pushManager.getSubscription();
      const applicationServerKey = decodeBase64Url(data.publicKey);
      const subscription =
        existingSubscription ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        }));
      const serialized = subscription.toJSON();
      if (!serialized.endpoint || !serialized.keys?.["p256dh"] || !serialized.keys["auth"]) {
        throw new Error("The browser returned an incomplete push subscription.");
      }
      const { error: saveError } = await supabase.from("web_push_subscriptions").upsert(
        {
          user_id: userId,
          endpoint: serialized.endpoint,
          p256dh: serialized.keys["p256dh"],
          auth: serialized.keys["auth"],
          user_agent: navigator.userAgent,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,endpoint" },
      );
      if (saveError) throw saveError;
      setAlertsEnabled(true);
      toast.success("Instant notifications enabled");
    } catch (error) {
      toast.error("Could not enable instant notifications", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setAlertBusy(false);
    }
  }

  async function openNotification(notification: { id: string; category: string; read: boolean }) {
    if (!notification.read) {
      const { error } = await supabase
        .from("notifications")
        .update({ read: true })
        .eq("id", notification.id);
      if (error) {
        toast.error("Could not update notification", { description: error.message });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ["in-app-notifications", userId] });
    }
    onNavigate(notification.category);
  }

  return (
    <details className="relative">
      <summary
        className="relative grid h-9 w-9 cursor-pointer list-none place-items-center rounded-md border bg-background hover:bg-muted"
        aria-label={`${unreadCount} unread notifications`}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[9px] font-bold text-white">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </summary>
      <section className="absolute right-0 z-50 mt-2 max-h-[28rem] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border bg-card p-3 text-foreground shadow-lift">
        <h2 className="px-2 py-1 text-sm font-semibold">Notifications</h2>
        {typeof window !== "undefined" && "Notification" in window && !alertsEnabled && (
          <button
            type="button"
            className="mb-2 w-full rounded-md border px-3 py-2 text-xs font-semibold text-brand hover:bg-muted"
            disabled={alertBusy}
            onClick={() => void enableAlerts()}
          >
            {alertBusy ? "Enabling…" : "Enable instant alerts"}
          </button>
        )}
        {notificationsQuery.error ? (
          <p role="alert" className="p-2 text-sm text-destructive">
            Could not load notifications: {notificationsQuery.error.message}
          </p>
        ) : notificationsQuery.data?.items.length ? (
          <ul className="divide-y">
            {notificationsQuery.data.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`w-full rounded-md px-2 py-3 text-left hover:bg-muted ${item.read ? "" : "bg-primary/5"}`}
                  onClick={() => void openNotification(item)}
                >
                  <span className="flex items-start gap-2">
                    {!item.read && (
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                    )}
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{item.title}</span>
                      {item.body && (
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {item.body}
                        </span>
                      )}
                      <time className="mt-1 block text-[10px] text-muted-foreground">
                        {new Date(item.created_at).toLocaleString("en-KE")}
                      </time>
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-2 text-sm text-muted-foreground">You have no notifications.</p>
        )}
      </section>
    </details>
  );
}

function decodeBase64Url(value: string): ArrayBuffer {
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const raw = atob(padded);
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return buffer;
}
