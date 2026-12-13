import { FunctionComponent } from "react";
import {
  Check,
  CollapseBox,
  Layout,
  Message,
  MovedToSubtitleFlow,
  Section,
  Slider,
} from "@/pages/Settings/components";

const SettingsSubtitlesSearchView: FunctionComponent = () => {
  return (
    <Layout name="Subtitles">
      <Section header="Upgrading subtitles">
        <Check
          label="Upgrade previously downloaded subtitles"
          settingKey="settings-general-upgrade_subs"
        ></Check>
        <Message>
          Schedule a task to upgrade subtitles previously downloaded by Bazarr.
        </Message>
        <CollapseBox settingKey="settings-general-upgrade_subs">
          <Slider
            label="Days to look back"
            suffix=" days"
            settingKey="settings-general-days_to_upgrade_subs"
            max={30}
            mb="lg"
          ></Slider>
          <Message>
            Number of days to go back in history to upgrade subtitles.
          </Message>
          <Check
            label="Upgrade manually downloaded or translated subtitles"
            settingKey="settings-general-upgrade_manual"
          ></Check>
          <Message>
            Enable or disable upgrade of manually downloaded or translated
            subtitles.
          </Message>
        </CollapseBox>
      </Section>
      <Section header="Search scores">
        <MovedToSubtitleFlow
          what="Minimum scores"
          step="Search online"
        ></MovedToSubtitleFlow>
      </Section>
      <Section header="Performance / optimization">
        <MovedToSubtitleFlow
          what="Adaptive searching"
          step="Search online"
        ></MovedToSubtitleFlow>
        <Check
          label="Search enabled providers simultaneously"
          settingKey="settings-general-multithreading"
        ></Check>
        <Message>
          Search multiple providers at once. (Don't choose this on low powered
          devices).
        </Message>
        <Check
          label="Skip video file hash calculation"
          settingKey="settings-general-skip_hashing"
        ></Check>
        <Message>
          Skip video file hashing during search process to prevent a sleeping
          hard disk drive from waking up. However, this may decrease your search
          results scores.
        </Message>
      </Section>
    </Layout>
  );
};

export default SettingsSubtitlesSearchView;
