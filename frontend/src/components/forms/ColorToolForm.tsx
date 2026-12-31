import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Button, Divider, Stack } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useSubtitleAction } from "@/apis/hooks";
import { Selector, SelectorOption } from "@/components";
import { msg, useTranslatedOptions } from "@/i18n";
import { useModals, withModal } from "@/modules/modals";
import { task } from "@/modules/task";
import FormUtils from "@/utilities/form";

const TaskName = "Changing Color";

const convertToAction = (color: string) => `color(name=${color})`;

const colorOptions: SelectorOption<string>[] = [
  {
    label: msg("White"),
    value: "white",
  },
  {
    label: msg("Light Gray"),
    value: "light-gray",
  },
  {
    label: msg("Red"),
    value: "red",
  },
  {
    label: msg("Green"),
    value: "green",
  },
  {
    label: msg("Yellow"),
    value: "yellow",
  },
  {
    label: msg("Blue"),
    value: "blue",
  },
  {
    label: msg("Magenta"),
    value: "magenta",
  },
  {
    label: msg("Cyan"),
    value: "cyan",
  },
  {
    label: msg("Black"),
    value: "black",
  },
  {
    label: msg("Dark Red"),
    value: "dark-red",
  },
  {
    label: msg("Dark Green"),
    value: "dark-green",
  },
  {
    label: msg("Dark Yellow"),
    value: "dark-yellow",
  },
  {
    label: msg("Dark Blue"),
    value: "dark-blue",
  },
  {
    label: msg("Dark Magenta"),
    value: "dark-magenta",
  },
  {
    label: msg("Dark Cyan"),
    value: "dark-cyan",
  },
  {
    label: msg("Dark Grey"),
    value: "dark-grey",
  },
];

interface Props {
  selections: FormType.ModifySubtitle[];
  onSubmit?: VoidFunction;
}

const ColorToolForm: FunctionComponent<Props> = ({ selections, onSubmit }) => {
  const { mutateAsync } = useSubtitleAction();
  const modals = useModals();
  const { t } = useTranslation();
  const colors = useTranslatedOptions(colorOptions);

  const form = useForm({
    initialValues: {
      color: "",
    },
    validate: {
      color: FormUtils.validation(
        (value) => colorOptions.find((op) => op.value === value) !== undefined,
        t("Must select a color"),
      ),
    },
  });

  return (
    <form
      onSubmit={form.onSubmit(({ color }) => {
        const action = convertToAction(color);

        selections.forEach((s) =>
          task.create(
            s.path ?? s.mediaTitle ?? "Unknown subtitle",
            TaskName,
            mutateAsync,
            {
              action,
              form: s,
            },
          ),
        );

        onSubmit?.();
        modals.closeSelf();
      })}
    >
      <Stack>
        <Selector
          required
          options={colors}
          {...form.getInputProps("color")}
        ></Selector>
        <Divider></Divider>
        <Button type="submit">{t("Start")}</Button>
      </Stack>
    </form>
  );
};

export const ColorToolModal = withModal(ColorToolForm, "color-tool", {
  title: msg("Change Color"),
});

export default ColorToolForm;
