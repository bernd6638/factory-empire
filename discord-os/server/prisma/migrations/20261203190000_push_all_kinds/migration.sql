-- Benachrichtigungen: bestehende Geräte erhalten ab jetzt alle Arten (leere Liste = alle, auch künftige)
UPDATE "PushSubscription" SET "kinds" = '{}';
