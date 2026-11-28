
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
    if (
      !process.env.SUPABASE_URL ||
      !process.env.SUPABASE_SECRET_KEY
    ) {
      throw new Error("Missing Supabase environment variables.");
    }

    const body = req.body || {};

    const { user_id, appname, password } = body;

    // App name is required for both operations.
    if (
      typeof appname !== "string" ||
      !appname.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "App name is required."
      });
    }

    const cleanAppname = appname.trim();

    // Find the app using its exact name.
    const { data: apps, error: searchError } = await supabase
      .from("apps")
      .select("subid, appname, password, blocked")
      .eq("appname", cleanAppname)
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

    // =================================================
    // TASK 1: ADMIN PASSWORD GENERATION
    // Activated when user_id is supplied.
    // =================================================

    if (Object.prototype.hasOwnProperty.call(body, "user_id")) {

      if (
        typeof user_id !== "string" ||
        !user_id.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "A valid user ID is required."
        });
      }

      // Check approved admin user IDs.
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

      // Generate a new random password.
      const newPassword = randomBytes(8)
        .toString("hex")
        .toUpperCase();

      // Generate bcrypt hash.
      const passwordHash = await bcrypt.hash(newPassword, 12);

      // Save the new hash.
      const { data: updatedApp, error: updateError } = await supabase
        .from("apps")
        .update({
          password: passwordHash,
          failed_attempts: 0,
          blocked: false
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

      return res.status(200).json({
        success: true,
        operation: "password_generation",
        message: "New app password generated successfully.",
        appname: updatedApp.appname,
        subid: updatedApp.subid,
        password: newPassword
      });
    }

    // =================================================
    // TASK 2: APP LOGIN
    // Activated when user_id is NOT supplied.
    // =================================================

    if (
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "App name and password are required."
      });
    }

    // Check whether the app is already blocked.
    if (app.blocked) {
      return res.status(403).json({
        success: false,
        message: "This account is blocked.",
        blocked: true
      });
    }

    // Check whether a password hash exists.
    if (!app.password) {
      return res.status(401).json({
        success: false,
        message: "No password has been generated for this app."
      });
    }

    // Verify the password using bcryptjs.
    // Supports your backend-generated $2b$ hashes.
    const passwordValid = await bcrypt.compare(
      password,
      app.password
    );

    // Let Supabase handle failed attempts, blocking,
    // resetting attempts and creating sessions.
    const { data: loginResult, error: loginError } =
      await supabase.rpc("complete_app_login", {
        p_subid: app.subid,
        p_password_valid: passwordValid
      });

    if (loginError) throw loginError;

    if (!loginResult) {
      throw new Error("Supabase returned an empty login result.");
    }

    // Incorrect password or blocked account.
    if (!loginResult.success) {
      return res.status(
        loginResult.blocked ? 403 : 401
      ).json({
        success: false,
        operation: "app_login",
        message: loginResult.message,
        failed_attempts: loginResult.failed_attempts,
        blocked: loginResult.blocked || false
      });
    }

    // Successful login.
    return res.status(200).json({
      success: true,
      operation: "app_login",
      message: "Login successful.",
      appname: app.appname,
      subid: app.subid,
      session_id: loginResult.session_id
    });

  } catch (error) {
    console.error("App endpoint error:", error.message);

    return res.status(500).json({
      success: false,
      message: "An internal server error occurred."
    });
  }
}
