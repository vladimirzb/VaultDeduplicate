import type { Meta, StoryObj } from "@storybook/react-vite";
import { LoginIndicators } from "./LoginDetails";

const login = { name: "Demo login", type: 1 };

const meta = {
  title: "Shared/LoginIndicators",
  component: LoginIndicators,
  args: { item: login, latest: false, showTotp: true, showPasskey: true },
} satisfies Meta<typeof LoginIndicators>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ProtectedLogin: Story = {
  args: {
    latest: true,
    item: {
      ...login,
      login: { totp: "demo", fido2Credentials: [{ rpId: "example.com" }] },
      fields: [{ name: "Demo field" }],
    },
  },
};

export const MultiplePasskeys: Story = {
  args: { item: { ...login, login: { fido2Credentials: [{ credentialId: "one" }, { credentialId: "two" }] } } },
};

export const InvalidTotp: Story = {
  args: { item: { ...login, login: { totp: " " } } },
};
