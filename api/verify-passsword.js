
import { createClient } from "@supabase/supabase-js";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  }
);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed."
    });
  }

  try {
    const { user_id, appname } = req.body || {};

    // Check required information.
    if (
      typeof user_id !== "string" ||
      typeof appname !== "string" ||
      !user_id.trim() ||
      !appname.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "User ID and app name are required."
      });
    }

    // Check Vercel's approved dashboard user IDs.
    const authorizedIds = (
      process.env.AUTHORIZED_DASHBOARD_USER_IDS || ""
    )
      .split(",")
      .map(id => id.trim().toLowerCase())
      .filter(Boolean);

    if (!authorizedIds.includes(user_id.trim().toLowerCase())) {
      return res.status(403).json({
        success: false,
        message: "This dashboard user ID is not authorized."
      });
    }

    // Find the app using its exact app name.
    const { data: apps, error: searchError } = await supabase
      .from("apps")
      .select("subid, appname")
      .eq("appname", appname.trim())
      .limit(2);

    if (searchError) throw searchError;

    if (!apps || apps.length === 0) {
      return res.status(404).json({
        success: false,
        message: "App not found."
      });
    }

    if (apps.length > 1) {
      return res.status(409).json({
        success: false,
        message: "Multiple apps have this name. App name must be unique."
      });
    }

    const app = apps[0];

    // Generate a new random password every time.
    const newPassword = randomBytes(8)
      .toString("hex")
      .toUpperCase();

    // Hash the new password.
    const passwordHash = await bcrypt.hash(newPassword, 12);

    // Replace the existing hash, if there is one.
    const { data: updatedApp, error: updateError } = await supabase
      .from("apps")
      .update({
        password: passwordHash
      })
      .eq("subid", app.subid)
      .select("subid, appname")
      .maybeSingle();

    if (updateError) throw updateError;

    if (!updatedApp) {
      return res.status(500).json({
        success: false,
        message: "Could not save the new password."
      });
    }

    // Return the original password once.
    return res.status(200).json({
      success: true,
      message: "New app password generated successfully.",
      appname: updatedApp.appname,
      subid: updatedApp.subid,
      password: newPassword
    });

  } catch (error) {
    console.error("Password generation error:", error.message);

    return res.status(500).json({
      success: false,
      message: "An internal server error occurred."
    });
  }
}
