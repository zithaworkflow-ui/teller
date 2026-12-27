export type CodeProjectVerification = {
  kind: "static" | "application" | "parametric-cad";
  checks: string[];
};
