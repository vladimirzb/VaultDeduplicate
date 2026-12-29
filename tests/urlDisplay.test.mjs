import assert from "node:assert/strict";
import { test } from "node:test";
import { maskUrlCredentials } from "../src/lib/vault/urlDisplay.ts";

test("join addresses hide the complete credentials and keep the destination visible", () => {
  for (const prefix of ["https://", "//", "", "ftp://", "http:\\\\"]) {
    const destination = "example.com:8080/path?tag=@name#end";
    const uri = prefix + "name:synthetic@part@" + destination;
    assert.equal(maskUrlCredentials(uri), prefix + "••••••••@" + destination);
  }
  assert.equal(maskUrlCredentials("https://name@example.com"), "https://••••••••@example.com");
  assert.equal(maskUrlCredentials("https://:synthetic@example.com"), "https://••••••••@example.com");
  for (const prefix of ["https://", "//", "\\\\", "/\\"]) {
    const redirect = "https://example.com/?next=" + prefix;
    assert.equal(maskUrlCredentials(redirect + "name:synthetic@dest.test/a"), redirect + "••••••••@dest.test/a");
  }
  assert.equal(maskUrlCredentials("https://example.com/#//name:synthetic@part@dest.test/a?to=//id@other.test"),
    "https://example.com/#//••••••••@dest.test/a?to=//••••••••@other.test");
  assert.equal(maskUrlCredentials("https://example.com/@profile?user=a@example.com"), undefined);
  assert.equal(maskUrlCredentials("example.com"), undefined);
});
