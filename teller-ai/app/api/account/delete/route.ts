import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { LOCAL_TEST_USER_ID } from "@/lib/local-test-auth";
import { deleteUserAccountData, getUserAccountData } from "@/lib/postgres";

export async function POST(request: Request) {
  const identity = await getAuthenticatedUser(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (identity.sub === LOCAL_TEST_USER_ID) {
    return NextResponse.json({ error: "Account deletion is unavailable for local test accounts." }, { status: 403 });
  }
  const accountNameFromIdentity =
    [identity.given_name, identity.family_name].filter(Boolean).join(" ") ||
    identity.name ||
    "Craden User";

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Confirm the account name to continue." }, { status: 400 });
  }
  const confirmationName =
    typeof body === "object" && body !== null && "confirmationName" in body &&
    typeof body.confirmationName === "string"
      ? body.confirmationName.trim()
      : "";

  try {
    const account = await getUserAccountData(identity.sub);
    const accountName =
      [account.firstName, account.surname].filter(Boolean).join(" ") ||
      accountNameFromIdentity;
    if (!confirmationName || confirmationName !== accountName) {
      return NextResponse.json({ error: "The confirmation name does not match your account name." }, { status: 400 });
    }

    await deleteUserAccountData(identity.sub);
    return NextResponse.json(
      {
        deleted: true,
        message: "Your Craden data was deleted. Your sign-in account remains active.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Account deletion failed:", error);
    return NextResponse.json(
      {
        error: "Could not delete your Craden data. Please try again.",
      },
      { status: 500 },
    );
  }
}
