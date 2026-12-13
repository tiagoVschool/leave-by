import { describe, expect, it } from "vitest";
import { strictSsl } from "./dbUrl";

describe("strictSsl", () => {
  it("asks for verify-full by name instead of Neon's sslmode=require", () => {
    expect(strictSsl("postgresql://u:p%40ss@ep-x.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"))
      .toBe("postgresql://u:p%40ss@ep-x.us-east-1.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require");
  });

  it("rewrites the other modes the driver treats as verify-full today", () => {
    expect(strictSsl("postgres://h/db?a=1&sslmode=prefer")).toBe("postgres://h/db?a=1&sslmode=verify-full");
    expect(strictSsl("postgres://h/db?sslmode=verify-ca&a=1")).toBe("postgres://h/db?sslmode=verify-full&a=1");
  });

  it("leaves other modes and addresses without sslmode alone", () => {
    expect(strictSsl("postgres://localhost:51214/template1?sslmode=disable")).toBe("postgres://localhost:51214/template1?sslmode=disable");
    expect(strictSsl("postgres://h/db?sslmode=verify-full")).toBe("postgres://h/db?sslmode=verify-full");
    expect(strictSsl("postgres://h/db?mysslmode=require")).toBe("postgres://h/db?mysslmode=require");
    expect(strictSsl("postgres://h/db")).toBe("postgres://h/db");
    expect(strictSsl(undefined)).toBeUndefined();
  });
});
