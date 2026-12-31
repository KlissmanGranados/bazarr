import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Group, Text, TextProps } from "@mantine/core";
import { BuildKey } from "@/utilities";

type LanguageTextProps = TextProps & {
  value: Language.Info;
  long?: boolean;
};

declare type LanguageComponent = {
  Text: typeof LanguageText;
  List: typeof LanguageList;
};

const LanguageText: FunctionComponent<LanguageTextProps> = ({
  value,
  long,
  ...props
}) => {
  const { t } = useTranslation();
  const result = useMemo(() => {
    const lang = long ? value.name : value.code2;
    const hi = long ? " HI" : ":HI";
    if (value.hi) {
      return lang + hi;
    }
    if (!value.forced) {
      return lang;
    }
    return long
      ? t("{{language}} Forced", { language: lang })
      : `${lang}:Forced`;
  }, [value, long, t]);

  return (
    <Text inherit {...props}>
      {result}
    </Text>
  );
};

type LanguageListProps = {
  value: Language.Info[];
};

const LanguageList: FunctionComponent<LanguageListProps> = ({ value }) => {
  return (
    <Group gap="xs">
      {value.map((v) => (
        <Badge key={BuildKey(v.code2, v.code2, v.hi)}>{v.name}</Badge>
      ))}
    </Group>
  );
};

const Components: LanguageComponent = {
  Text: LanguageText,
  List: LanguageList,
};

export default Components;
