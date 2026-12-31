import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useLanguageProfiles } from "@/apis/hooks";

interface Props {
  index: number | null;
  empty?: string;
}

const LanguageProfileName: FunctionComponent<Props> = ({ index, empty }) => {
  const { t } = useTranslation();
  const { data } = useLanguageProfiles();

  const name = useMemo(
    () =>
      data?.find((v) => v.profileId === index)?.name ??
      empty ??
      t("Unknown Profile"),
    [data, empty, index, t],
  );

  return <>{name}</>;
};

export default LanguageProfileName;
