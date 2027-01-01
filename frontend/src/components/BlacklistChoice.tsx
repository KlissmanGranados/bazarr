import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox, Text } from "@mantine/core";

interface Props {
  /** False when no provider delivered the file: there is nothing to blacklist. */
  available: boolean;
  defaultChecked?: boolean;
  onChange: (checked: boolean) => void;
}

/** Asks, when deleting subtitles, whether to blacklist them too. */
const BlacklistChoice: FunctionComponent<Props> = ({
  available,
  defaultChecked,
  onChange,
}) => {
  const { t } = useTranslation();

  if (!available) {
    return (
      <Text size="sm" c="dimmed">
        {t("Not from a provider, there is nothing to blacklist")}
      </Text>
    );
  }
  return (
    <Checkbox
      label={t("Also send to the blacklist")}
      description={t(
        "The same file is not downloaded again and a replacement is searched. Only for subtitles from a provider. You can undo it in Activity, Blacklist.",
      )}
      defaultChecked={defaultChecked}
      onChange={(event) => onChange(event.currentTarget.checked)}
    />
  );
};

export default BlacklistChoice;
