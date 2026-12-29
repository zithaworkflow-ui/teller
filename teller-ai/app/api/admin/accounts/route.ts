import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import {
  findUserAccountIdsByEmail,
  getAllUserAccountData,
  updateUserAccountPlan,
} from "@/lib/postgres";
import { plans } from "@/lib/plans";
import {
  getVoicePromptManagerPlanKey,
  isVoicePromptManager,
} from "@/lib/voice-prompt-access";

export async function GET(request: Request) {
  const identity = await getAuthenticatedUser(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!isVoicePromptManager(identity.email, identity.email_verified)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  try {
    const accountRows = await getAllUserAccountData();
    const accounts = accountRows.map((account) => {
      const planKey = getVoicePromptManagerPlanKey(
        account.planKey,
        account.email,
        account.emailVerified,
      );
      return {
        email: account.email,
        name: [account.firstName, account.surname].filter(Boolean).join(" "),
        plan: plans[planKey].name,
        country: account.country,
        phone: account.phoneNumber,
        accountUpdatedAt: account.updatedAt.toISOString(),
      };
    });

    return NextResponse.json(
      { exportedAt: new Date().toISOString(), accountCount: accounts.length, accounts },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Could not load Postgres accounts for export:", error);
    return NextResponse.json({ error: "Could not load account details for export." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const identity = await getAuthenticatedUser(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!isVoicePromptManager(identity.email, identity.email_verified)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Provide a valid JSON request." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "Provide an email and plan." }, { status: 400 });
  }

  const email = (body as Record<string, unknown>).email;
  const requestedPlanKey = (body as Record<string, unknown>).planKey;
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return NextResponse.json({ error: "Enter a valid account email." }, { status: 400 });
  }
  if (
    requestedPlanKey !== "free" &&
    requestedPlanKey !== "pro-monthly" &&
    requestedPlanKey !== "business-monthly"
  ) {
    return NextResponse.json({ error: "Choose Free, Pro, or Business." }, { status: 400 });
  }

  const targetEmail = email.trim();
  const planKey = requestedPlanKey;
  try {
    const matchingUserIds = await findUserAccountIdsByEmail(targetEmail);
    if (matchingUserIds.length === 0) {
      return NextResponse.json(
        { error: "No verified Postgres account matches that email." },
        { status: 404 },
      );
    }
    if (matchingUserIds.length > 1) {
      return NextResponse.json(
        { error: "More than one Postgres account matches that email." },
        { status: 409 },
      );
    }
    const targetUserId = matchingUserIds[0];
    if (targetUserId === identity.sub) {
      return NextResponse.json({ error: "You can only change another user's tier." }, { status: 400 });
    }

    await updateUserAccountPlan(targetUserId, planKey);
    return NextResponse.json({
      email: targetEmail,
      plan: plans[planKey].name,
    });
  } catch (error) {
    console.error("Could not update the Postgres account tier:", error);
    return NextResponse.json({ error: "Could not update the account tier." }, { status: 500 });
  }
}
