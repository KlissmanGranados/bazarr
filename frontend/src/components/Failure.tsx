import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mantine/core";
import { MediaLink } from "./MediaLink";

interface Props {
  item: RejectedSync.Item;
  onNavigate?: () => void;
}

/** The media that failed, linked, or the name of the job. */
export const FailureTitle: FunctionComponent<Props> = ({ item, onNavigate }) =>
  item.type === "job" ? (
    <Text size="sm" fw={600} style={{ overflowWrap: "anywhere" }}>
      {item.title}
    </Text>
  ) : (
    <MediaLink media={item} onNavigate={onNavigate} />
  );

const Reason: FunctionComponent<{ reason: RejectedSync.Reason }> = ({
  reason,
}) => {
  const { t } = useTranslation();
  const { code, limit, detail } = reason;
  const value =
    code === "offset" ? Math.abs(reason.value ?? 0).toFixed(1) : reason.value;

  const text = () => {
    switch (code) {
      case "offset":
        return t("Offset of {{value}} s, above the limit of {{limit}} s", {
          value,
          limit,
        });
      case "score":
        return t("Match score of {{value}}, below the minimum of {{limit}}", {
          value,
          limit,
        });
      case "framerate":
        return t(
          "Framerate deviation of {{value}}, above the limit of {{limit}}",
          { value, limit },
        );
      case "unsure":
        return detail
          ? t("The sync engine was not sure of the result: {{detail}}", {
              detail,
            })
          : t("The sync engine was not sure of the result");
      case "job":
        return detail;
      case "error":
        return t("The sync could not run: {{detail}}", { detail });
      default:
        return t("The sync failed. See the log for the details.");
    }
  };

  return (
    <Text size="sm" style={{ overflowWrap: "anywhere" }}>
      {text()}
    </Text>
  );
};

/** Why it failed. */
export const FailureReasons: FunctionComponent<{ item: RejectedSync.Item }> = ({
  item,
}) => (
  <>
    {item.reasons.map((reason) => (
      <Reason key={reason.code} reason={reason} />
    ))}
  </>
);
