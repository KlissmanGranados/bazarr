import { FunctionComponent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { TFunction } from "i18next";

interface Props {
  children: (t: TFunction) => ReactNode;
}

// The tour steps are module constants: this lets their text follow the language.
const Translated: FunctionComponent<Props> = ({ children }) => {
  const { t } = useTranslation();

  return children(t);
};

export default Translated;
