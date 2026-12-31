import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Anchor } from "@mantine/core";
import {
  CollapseBox,
  Message,
  Password,
  Section,
  Selector,
  Text,
} from "@/pages/Settings/components";
import { antiCaptchaOption } from "./options";

const AntiCaptchaSection: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <Section header={t("Anti-captcha options")}>
      <Selector
        clearable
        label={t("Choose the anti-captcha provider you want to use")}
        placeholder={t("Select a provider")}
        settingKey="settings-general-anti_captcha_provider"
        options={antiCaptchaOption}
      ></Selector>
      <Message></Message>
      <CollapseBox
        settingKey="settings-general-anti_captcha_provider"
        on={(value) => value === "anti-captcha"}
      >
        <Text
          label={t("Account Key")}
          settingKey="settings-anticaptcha-anti_captcha_key"
        ></Text>
        {/* i18n-ignore: site name */}
        <Anchor href="http://getcaptchasolution.com/eixxo1rsnw">
          Anti-Captcha.com
        </Anchor>
        <Message>{t("Link to subscribe")}</Message>
      </CollapseBox>
      <CollapseBox
        settingKey="settings-general-anti_captcha_provider"
        on={(value) => value === "death-by-captcha"}
      >
        <Text
          label={t("Username")}
          settingKey="settings-deathbycaptcha-username"
        ></Text>
        <Password
          label={t("Password")}
          settingKey="settings-deathbycaptcha-password"
        ></Password>
        {/* i18n-ignore: site name */}
        <Anchor href="https://www.deathbycaptcha.com">
          DeathByCaptcha.com
        </Anchor>
        <Message>{t("Link to subscribe")}</Message>
      </CollapseBox>
      <CollapseBox
        settingKey="settings-general-anti_captcha_provider"
        on={(value) => value === "captchaai"}
      >
        <Text
          label={t("Account Key")}
          settingKey="settings-captchaai-captchaai_key"
        ></Text>
        {/* i18n-ignore: site name */}
        <Anchor href="https://captchaai.com">CaptchaAI.com</Anchor>
        <Message>{t("Link to subscribe")}</Message>
      </CollapseBox>
    </Section>
  );
};

export default AntiCaptchaSection;
