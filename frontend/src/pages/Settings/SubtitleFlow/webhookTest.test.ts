import { describe, expect, it } from "vitest";
import * as hooks from "@/apis/hooks/system";
import api from "@/apis/raw";

// The endpoint behind the webhook test was removed from the server.
describe("webhook test", () => {
  it("has no hook and no API call left", () => {
    expect(hooks).not.toHaveProperty("useSystemWebhookTestMutation");
    expect("testWebhook" in api.system).toBe(false);
  });
});
