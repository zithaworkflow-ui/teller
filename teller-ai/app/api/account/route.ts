import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { plans } from "@/lib/plans";
import { getVoicePromptManagerPlanKey } from "@/lib/voice-prompt-access";
import {
  getCurrentUsageMonth,
  getUserAccountData,
  getUserChatData,
  getUserDailyImageUsage,
  getUserDailyVideoUsage,
  getUserProfilePicture,
  syncUserAccountIdentity,
  updateUserAccountProfile,
} from "@/lib/postgres";
import { LOCAL_TEST_USER_ID } from "@/lib/local-test-auth";
import { COUNTRY_OPTIONS, PHONE_CODE_OPTIONS, splitInternationalPhone } from "@/lib/country-options";

export async function GET(request: Request) {
  const identity = await getAuthenticatedUser(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const userId = identity.sub;

  if (userId === LOCAL_TEST_USER_ID && process.env.NODE_ENV === "development") {
    return NextResponse.json({
      name: "Local Test Account",
      firstName: "Local",
      surname: "Test Account",
      email: "local-test@example.test",
      country: "",
      phone: "",
      picture: "",
      hasCustomPicture: false,
      plan: plans.free.name,
      billingInterval: plans.free.interval,
      usageLimit: plans.free.usageLimit,
      usageCount: 0,
      imageGenerationLimit: plans.free.imageGenerationLimit,
      imageGenerationCount: 0,
      videoGenerationLimit: plans.free.videoGenerationLimit,
      videoGenerationCount: 0,
    });
  }

  try {
    await syncUserAccountIdentity(userId, {
      email: identity.email || "",
      emailVerified: Boolean(identity.email_verified),
      firstName: identity.given_name || "",
      surname: identity.family_name || "",
    });
    const [account, chatData, imageGenerationCount, videoGenerationCount, profilePicture] = await Promise.all([
      getUserAccountData(userId),
      getUserChatData(userId),
      getUserDailyImageUsage(userId),
      getUserDailyVideoUsage(userId),
      getUserProfilePicture(userId),
    ]);
    const planKey = getVoicePromptManagerPlanKey(
      account.planKey,
      identity.email,
      identity.email_verified,
    );
    const plan = plans[planKey];
    const usageMonth = getCurrentUsageMonth();
    const usageCount = chatData?.usageMonth === usageMonth ? chatData.usageCount : 0;
    const parsedPhone = splitInternationalPhone(account.phoneNumber);
    const phoneCountry = PHONE_CODE_OPTIONS.find(
      (option) => option.code === account.phoneCountry && option.dialCode === parsedPhone.phoneCountryCode,
    )?.code || PHONE_CODE_OPTIONS.find((option) => option.dialCode === parsedPhone.phoneCountryCode)?.code || "US";
    const name = [account.firstName, account.surname].filter(Boolean).join(" ") || identity.name || "";

    return NextResponse.json({
      name,
      firstName: account.firstName || identity.given_name || name.split(" ")[0] || "",
      surname: account.surname || identity.family_name || name.split(" ").slice(1).join(" ") || "",
      email: identity.email || "",
      country: account.country,
      phone: account.phoneNumber,
      phoneCountryCode: parsedPhone.phoneCountryCode,
      phoneCountry,
      phoneNumber: parsedPhone.phoneNumber,
      picture: profilePicture
        ? `data:${profilePicture.contentType};base64,${profilePicture.mediaData.toString("base64")}`
        : identity.picture || "",
      hasCustomPicture: Boolean(profilePicture),
      plan: plan.name,
      billingInterval: plan.interval,
      usageLimit: plan.usageLimit,
      usageCount,
      imageGenerationLimit: plan.imageGenerationLimit,
      imageGenerationCount,
      videoGenerationLimit: plan.videoGenerationLimit,
      videoGenerationCount,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Account API error:", error);
    return NextResponse.json({ error: "Could not load account." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const identity = await getAuthenticatedUser(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const userId = identity.sub;

  if (userId === LOCAL_TEST_USER_ID && process.env.NODE_ENV === "development") {
    try {
      const body = await request.json();
      const firstName = typeof body.firstName === "string" ? body.firstName.trim() : "";
      const surname = typeof body.surname === "string" ? body.surname.trim() : "";
      const country = typeof body.country === "string" ? body.country.trim().toUpperCase() : "";
      const phoneCountry = typeof body.phoneCountry === "string" ? body.phoneCountry.trim().toUpperCase() : "US";
      const phoneCountryCode = PHONE_CODE_OPTIONS.find((option) => option.code === phoneCountry)?.dialCode || "";
      const phoneNumber = typeof body.phoneNumber === "string" ? body.phoneNumber.trim() : "";
      return NextResponse.json({
        name: [firstName, surname].filter(Boolean).join(" "),
        firstName,
        surname,
        country,
        phone: `${phoneCountryCode}${phoneNumber.replace(/\D/g, "")}`,
        phoneCountryCode,
        phoneCountry,
        phoneNumber,
      });
    } catch {
      return NextResponse.json({ error: "Could not update profile." }, { status: 400 });
    }
  }

  try {
    const body = await request.json();
    const firstName = typeof body.firstName === "string" ? body.firstName.trim() : "";
    const surname = typeof body.surname === "string" ? body.surname.trim() : "";
    const country = typeof body.country === "string" ? body.country.trim().toUpperCase() : "";
    const phoneCountry = typeof body.phoneCountry === "string" ? body.phoneCountry.trim().toUpperCase() : "US";
    const selectedPhoneCountry = PHONE_CODE_OPTIONS.find((option) => option.code === phoneCountry);
    const phoneCountryCode = selectedPhoneCountry?.dialCode || "";
    const rawPhoneNumber = typeof body.phoneNumber === "string" ? body.phoneNumber.trim() : "";
    const phoneDigits = rawPhoneNumber.replace(/[\s().-]/g, "");
    const phone = phoneDigits ? `${phoneCountryCode}${phoneDigits}` : "";

    if (!firstName || !surname || firstName.length > 60 || surname.length > 60) {
      return NextResponse.json({ error: "Enter a valid name and surname (up to 60 characters each)." }, { status: 400 });
    }
    if (phone.length > 40) {
      return NextResponse.json({ error: "Enter a valid phone number." }, { status: 400 });
    }
    if (country && !COUNTRY_OPTIONS.some((option) => option.code === country)) {
      return NextResponse.json({ error: "Select a supported country." }, { status: 400 });
    }
    if (!selectedPhoneCountry) {
      return NextResponse.json({ error: "Select a supported phone country code." }, { status: 400 });
    }
    if (rawPhoneNumber && (!/^\d+$/.test(phoneDigits) || phoneDigits.length < 4 || phoneDigits.length > 15)) {
      return NextResponse.json({ error: "Enter a valid phone number." }, { status: 400 });
    }

    await updateUserAccountProfile(userId, {
      firstName,
      surname,
      country,
      phoneCountry,
      phoneNumber: phone,
    });
    const name = [firstName, surname].filter(Boolean).join(" ");
    return NextResponse.json({ name, firstName, surname, country, phone, phoneCountryCode, phoneCountry, phoneNumber: phoneDigits });
  } catch (error) {
    console.error("Account profile update error:", error);
    return NextResponse.json(
      {
        error: "Could not update profile.",
        detail: error instanceof Error ? error.message : "Unknown profile update error.",
      },
      { status: 500 },
    );
  }
}