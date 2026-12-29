import type { Meta, StoryObj } from "@storybook/react-vite";
import FieldValues from "./FieldValues";
import { useReveal } from "./useReveal";

const meta = {
  title: "Shared/FieldValues",
  component: FieldValues,
  render: function Preview(args) {
    const reveal = useReveal();
    return <FieldValues {...args} reveal={reveal} />;
  },
  argTypes: { reveal: { control: false } },
  args: { login: "Demo login" },
} satisfies Meta<typeof FieldValues>;

export default meta;
type Story = StoryObj<Omit<React.ComponentProps<typeof FieldValues>, "reveal" | "login">>;

export const CustomFields: Story = {
  args: {
    name: "Custom fields",
    values: [
      { id: "office", label: "Field 1", detail: "Demo office" },
      { id: "team", label: "Field 2", detail: "Demo team" },
    ],
  },
};
