"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, ExternalLink } from "lucide-react";

interface NotificationItem {
  id: string;
  kind: string;
  severity: "INFO" | "WARN" | "HIGH" | "CRITICAL";
  shipmentRef: string | null;
  orderRef: string | null;
  title: string;
  body: string;
  actionUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

function relativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        unreadCount?: number;
        notifications?: NotificationItem[];
      };
      if (data.ok) {
        setUnreadCount(Number(data.unreadCount ?? 0));
        setItems(Array.isArray(data.notifications) ? data.notifications : []);
      }
    } catch {
      // Non-fatal network poll
    }
  }, []);

  useEffect(() => {
    void fetchNotifications();
    const onDirty = () => {
      void fetchNotifications();
    };
    window.addEventListener("logisops:notifications-dirty", onDirty);
    const interval = setInterval(() => {
      void fetchNotifications();
    }, 30_000);
    return () => {
      window.removeEventListener("logisops:notifications-dirty", onDirty);
      clearInterval(interval);
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  const markRead = async (payload: { ids?: string[]; markAll?: boolean }) => {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "ControlTowerNotifications",
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          unreadCount?: number;
          notifications?: NotificationItem[];
        };
        setUnreadCount(Number(data.unreadCount ?? 0));
        if (Array.isArray(data.notifications)) {
          setItems(data.notifications);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="notif-wrap" ref={containerRef}>
      <button
        type="button"
        className="tour-trigger notif-trigger"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={`Team notifications (${unreadCount} unread)`}
        aria-expanded={open}
        title="Team notifications"
      >
        <Bell size={15} strokeWidth={1.85} aria-hidden="true" />
        {unreadCount > 0 ? (
          <span className="notif-badge" aria-hidden="true">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          className="notif-popover"
          role="dialog"
          aria-label="Team dispatch and operational notifications"
        >
          <div className="notif-popover-head">
            <div>
              <strong>Team Notifications</strong>
              <span>
                {unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}
              </span>
            </div>
            {unreadCount > 0 ? (
              <button
                type="button"
                className="notif-mark-btn"
                disabled={loading}
                onClick={() => void markRead({ markAll: true })}
              >
                <CheckCheck size={13} aria-hidden="true" />
                <span>Mark all read</span>
              </button>
            ) : null}
          </div>

          <div className="notif-list">
            {items.length === 0 ? (
              <div className="notif-empty">
                <strong>No team alerts yet</strong>
                <p>
                  Warehouse dispatch tasks, policy approvals, and exceptions appear
                  here in real time as AI agents process orders.
                </p>
              </div>
            ) : (
              items.map((item) => (
                <Link
                  key={item.id}
                  href={item.actionUrl || "/warehouses"}
                  className={`notif-item${item.isRead ? " is-read" : ""}`}
                  onClick={() => {
                    if (!item.isRead) {
                      void markRead({ ids: [item.id] });
                    }
                    setOpen(false);
                  }}
                >
                  <span
                    className={`notif-dot notif-sev-${item.severity.toLowerCase()}`}
                    aria-hidden="true"
                  />
                  <div className="notif-item-body">
                    <div className="notif-item-top">
                      <strong>{item.title}</strong>
                      <span className="notif-time">{relativeTime(item.createdAt)}</span>
                    </div>
                    <p>{item.body}</p>
                    <span className="notif-action-hint">
                      <span>Open workbench</span>
                      <ExternalLink size={11} aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
