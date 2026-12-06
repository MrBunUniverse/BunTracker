import { Localized, useLocalization } from '@fluent/react';
import { useEffect } from 'react';
import { FieldPath, useForm } from 'react-hook-form';
import { CheckBox } from '@/components/commons/Checkbox';
import { Typography } from '@/components/commons/Typography';
import {
  SettingsPageLayout,
  SettingsPagePaneLayout,
} from '@/components/settings/SettingsPageLayout';
import { defaultConfig, DeveloperModeConfig, useConfig } from '@/hooks/config';
import { SquaresIcon } from '@/components/commons/icon/SquaresIcon';
import { NumberSelector } from '@/components/commons/NumberSelector';
import { useLocaleConfig } from '@/i18n/config';
import { LangSelector } from '@/components/commons/LangSelector';
import { BellIcon } from '@/components/commons/icon/BellIcon';
import { Range } from '@/components/commons/Range';
import { Dropdown } from '@/components/commons/Dropdown';
import { ArrowRightLeftIcon } from '@/components/commons/icon/ArrowIcons';
import { SystemFileInput } from '@/components/commons/SystemFileInput';
import { useElectron } from '@/hooks/electron';

interface InterfaceSettingsForm {
  appearance: {
    textSize: number;
    animations: boolean;
    showBatteryIndicator: boolean;
    fonts: string;
  };
  behavior: {
    performanceMode: boolean;
    fastPreviewRefresh: boolean;
    useTray: boolean;
    discordPresence: boolean;
    bvhDirectory: string | null;
  };
  notifications: {
    watchNewDevices: boolean;
    feedbackSound: boolean;
    feedbackSoundVolume: number;
    connectedTrackersWarning: boolean;
  };
  developer: DeveloperModeConfig & {
    enabled: boolean;
  };
}

export function InterfaceSettings() {
  const electron = useElectron();
  const { currentLocales } = useLocaleConfig();
  const { l10n } = useLocalization();
  const { config, setConfig } = useConfig();
  const { control, watch, handleSubmit } = useForm<InterfaceSettingsForm>({
    defaultValues: {
      appearance: {
        textSize: config?.textSize ?? defaultConfig.textSize,
        animations: config?.animations ?? defaultConfig.animations,
        showBatteryIndicator:
          config?.showBatteryIndicator ?? defaultConfig.showBatteryIndicator,
        fonts: config?.fonts.join(',') ?? defaultConfig.fonts.join(','),
      },
      notifications: {
        watchNewDevices:
          config?.watchNewDevices ?? defaultConfig.watchNewDevices,
        feedbackSound: config?.feedbackSound ?? defaultConfig.feedbackSound,
        feedbackSoundVolume:
          config?.feedbackSoundVolume ?? defaultConfig.feedbackSoundVolume,
        connectedTrackersWarning:
          config?.connectedTrackersWarning ??
          defaultConfig.connectedTrackersWarning,
      },
      behavior: {
        performanceMode:
          config?.performanceMode ?? defaultConfig.performanceMode,
        fastPreviewRefresh:
          config?.fastPreviewRefresh ?? defaultConfig.fastPreviewRefresh,
        useTray: config?.useTray ?? defaultConfig.useTray ?? false,
        discordPresence:
          config?.discordPresence ?? defaultConfig.discordPresence,
        bvhDirectory: config?.bvhDirectory ?? defaultConfig.bvhDirectory,
      },
      developer: {
        enabled: config?.debug ?? defaultConfig.debug,
        highContrast:
          config?.devSettings?.highContrast ??
          defaultConfig.devSettings.highContrast,
        preciseRotation:
          config?.devSettings?.preciseRotation ??
          defaultConfig.devSettings.preciseRotation,
        fastDataFeed:
          config?.devSettings?.fastDataFeed ??
          defaultConfig.devSettings.fastDataFeed,
        filterSlimesAndHMD:
          config?.devSettings?.filterSlimesAndHMD ??
          defaultConfig.devSettings.filterSlimesAndHMD,
        sortByName:
          config?.devSettings?.sortByName ??
          defaultConfig.devSettings.sortByName,
        rawSlimeRotation:
          config?.devSettings?.rawSlimeRotation ??
          defaultConfig.devSettings.rawSlimeRotation,
        moreInfo:
          config?.devSettings?.moreInfo ?? defaultConfig.devSettings.moreInfo,
      },
    },
  });

  const fontOptions = [
    {
      label: 'SF Pro (Apple System)',
      value: '-apple-system',
      fontName:
        '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "SF Pro", sans-serif',
    },
    {
      label: l10n.getString('settings-interface-appearance-font-slime_font'),
      value: 'poppins',
      fontName: 'poppins, Noto Sans',
    },
    {
      label: 'OpenDyslexic',
      value: 'OpenDyslexic',
      fontName: 'OpenDyslexic',
    },
    { label: 'Lexend', value: 'Lexend', fontName: 'Lexend' },
    { label: 'Ubuntu', value: 'Ubuntu', fontName: 'Ubuntu' },
    {
      label: 'Noto Sans',
      value: 'Noto Sans',
      fontName: 'Noto Sans',
    },
    {
      label: l10n.getString('settings-interface-appearance-font-os_font'),
      value: 'ui-sans-serif',
    },
  ];

  const onSubmit = (values: InterfaceSettingsForm) => {
    setConfig({
      watchNewDevices: values.notifications.watchNewDevices,
      feedbackSound: values.notifications.feedbackSound,
      feedbackSoundVolume: values.notifications.feedbackSoundVolume,
      connectedTrackersWarning: values.notifications.connectedTrackersWarning,

      fonts: values.appearance.fonts.split(','),
      textSize: values.appearance.textSize,
      animations: values.appearance.animations,
      showBatteryIndicator: values.appearance.showBatteryIndicator,

      performanceMode: values.behavior.performanceMode,
      fastPreviewRefresh: values.behavior.fastPreviewRefresh,
      useTray: values.behavior.useTray,
      discordPresence: values.behavior.discordPresence,
      bvhDirectory: values.behavior.bvhDirectory,

      debug: values.developer.enabled,
      devSettings: values.developer,
    });
  };

  const percentageFormat = Intl.NumberFormat(currentLocales, {
    style: 'percent',
    maximumFractionDigits: 0,
  });

  useEffect(() => {
    const subscription = watch(() => handleSubmit(onSubmit)());
    return () => subscription.unsubscribe();
  }, []);

  const devToggles = {
    highContrast: 'high_contrast',
    preciseRotation: 'precise_rotation',
    fastDataFeed: 'fast_data_feed',
    filterSlimesAndHMD: 'filter_slimes_and_hmd',
    sortByName: 'sort_by_name',
    rawSlimeRotation: 'raw_slime_rotation',
    moreInfo: 'more_info',
  };

  return (
    <SettingsPageLayout>
      <form
        className="flex flex-col gap-2 w-full"
        // Don't resize the font size for this page because you have access to font resizing on it and we don't want to break the layout just in case
        style={
          {
            '--font-size': '12rem',
            '--font-size-standard': '12rem',
            '--font-size-vr': '16rem',
            '--font-size-title': '25rem',
          } as React.CSSProperties
        }
      >
        <SettingsPagePaneLayout icon={<BellIcon />} id="notifications">
          <>
            <Typography variant="main-title">
              {l10n.getString('settings-interface-notifications')}
            </Typography>

            <div className="pt-2">
              <Typography variant="section-title">
                {l10n.getString('settings-general-interface-serial_detection')}
              </Typography>
            </div>

            <div className="flex flex-col pt-1 pb-2">
              <Typography>
                {l10n.getString(
                  'settings-general-interface-serial_detection-description'
                )}
              </Typography>
            </div>
            <div className="settings-grid pb-4">
              <CheckBox
                variant="toggle"
                control={control}
                outlined
                name="notifications.watchNewDevices"
                label={l10n.getString(
                  'settings-general-interface-serial_detection-label'
                )}
              />
            </div>

            <Typography variant="section-title">
              {l10n.getString('settings-general-interface-feedback_sound')}
            </Typography>
            <div className="flex flex-col pt-1 pb-2">
              <Typography>
                {l10n.getString(
                  'settings-general-interface-feedback_sound-description'
                )}
              </Typography>
            </div>
            <div className="settings-grid pb-4">
              <CheckBox
                variant="toggle"
                control={control}
                outlined
                name="notifications.feedbackSound"
                label={l10n.getString(
                  'settings-general-interface-feedback_sound-label'
                )}
              />
            </div>
            <div className="settings-grid pb-4">
              <NumberSelector
                control={control}
                name="notifications.feedbackSoundVolume"
                label={l10n.getString(
                  'settings-general-interface-feedback_sound-volume'
                )}
                valueLabelFormat={(value) => percentageFormat.format(value)}
                min={0.1}
                max={1.0}
                step={0.1}
              />
            </div>

            <Typography variant="section-title">
              {l10n.getString(
                'settings-general-interface-connected_trackers_warning'
              )}
            </Typography>
            <div className="flex flex-col pt-1 pb-2">
              <Typography>
                {l10n.getString(
                  'settings-general-interface-connected_trackers_warning-description'
                )}
              </Typography>
            </div>
            <div className="settings-grid pb-4">
              <CheckBox
                variant="toggle"
                control={control}
                outlined
                name="notifications.connectedTrackersWarning"
                label={l10n.getString(
                  'settings-general-interface-connected_trackers_warning-label'
                )}
              />
            </div>
          </>
        </SettingsPagePaneLayout>

        <SettingsPagePaneLayout icon={<ArrowRightLeftIcon />} id="behavior">
          <>
            <Typography variant="main-title">
              {l10n.getString('settings-interface-behavior')}
            </Typography>
            <div className="pt-2">
              <Typography variant="section-title">
                {l10n.getString('settings-interface-performance')}
              </Typography>
              <div className="flex flex-col gap-2 pt-1 pb-4">
                <Typography>
                  {l10n.getString('settings-interface-performance-description')}
                </Typography>
                <CheckBox
                  variant="toggle"
                  control={control}
                  outlined
                  name="behavior.performanceMode"
                  label={l10n.getString('settings-interface-performance-label')}
                />
                {watch('behavior.performanceMode') && (
                  <div className="flex flex-col gap-1 pl-4">
                    <CheckBox
                      variant="toggle"
                      control={control}
                      outlined
                      name="behavior.fastPreviewRefresh"
                      label={l10n.getString(
                        'settings-interface-performance-fast_preview'
                      )}
                    />
                    <Typography>
                      {l10n.getString(
                        'settings-interface-performance-fast_preview-description'
                      )}
                    </Typography>
                  </div>
                )}
              </div>
              {electron.isElectron && (
                <>
                  <Typography variant="section-title">
                    {l10n.getString('settings-general-interface-use_tray')}
                  </Typography>
                  <div className="flex flex-col pt-1 pb-2">
                    <Typography>
                      {l10n.getString(
                        'settings-general-interface-use_tray-description'
                      )}
                    </Typography>
                  </div>
                  <div className="settings-grid pb-4">
                    <CheckBox
                      variant="toggle"
                      control={control}
                      outlined
                      name="behavior.useTray"
                      label={l10n.getString(
                        'settings-general-interface-use_tray-label'
                      )}
                    />
                  </div>
                </>
              )}

              <Typography variant="section-title">
                {l10n.getString('settings-general-interface-discord_presence')}
              </Typography>
              <div className="flex flex-col pt-1 pb-2">
                <Typography>
                  {l10n.getString(
                    'settings-general-interface-discord_presence-description'
                  )}
                </Typography>
              </div>
              <div className="settings-grid pb-4">
                <CheckBox
                  variant="toggle"
                  control={control}
                  outlined
                  name="behavior.discordPresence"
                  label={l10n.getString(
                    'settings-general-interface-discord_presence-label'
                  )}
                />
              </div>

              <Typography variant="section-title">
                {l10n.getString('settings-general-interface-dev_mode')}
              </Typography>
              <div className="flex flex-col pt-1 pb-2">
                <Typography>
                  {l10n.getString(
                    'settings-general-interface-dev_mode-description'
                  )}
                </Typography>
              </div>
              <div className="grid grid-cols-1 gap-2 pb-4 w-full">
                <CheckBox
                  variant="toggle"
                  control={control}
                  outlined
                  name="developer.enabled"
                  label={l10n.getString(
                    'settings-general-interface-dev_mode-label'
                  )}
                />
                {!!config?.debug && (
                  <div className="grid grid-cols-2 w-full rounded-md gap-2">
                    {Object.entries(devToggles).map(([name, label], i) => (
                      <CheckBox
                        key={i}
                        control={control}
                        variant="toggle"
                        outlined
                        name={
                          `developer.${name}` as FieldPath<InterfaceSettingsForm>
                        }
                        label={l10n.getString(`widget-developer_mode-${label}`)}
                      />
                    ))}
                  </div>
                )}
              </div>

              {electron.isElectron && (
                <>
                  <Typography variant="section-title">
                    {l10n.getString(
                      'settings-interface-behavior-bvh_directory'
                    )}
                  </Typography>
                  <div className="flex flex-col pt-1 pb-2">
                    <Localized
                      id={
                        'settings-interface-behavior-bvh_directory-description'
                      }
                    >
                      <Typography />
                    </Localized>
                  </div>
                  <div className="grid gap-3 pb-5">
                    <SystemFileInput
                      name="behavior.bvhDirectory"
                      rules={{
                        required: false,
                      }}
                      control={control}
                      label="settings-interface-behavior-bvh_directory-label"
                      directory
                    />
                  </div>
                </>
              )}
            </div>
          </>
        </SettingsPagePaneLayout>

        <SettingsPagePaneLayout icon={<SquaresIcon />} id="appearance">
          <>
            <Typography variant="main-title">
              {l10n.getString('settings-interface-appearance')}
            </Typography>

            <Typography variant="section-title">
              {l10n.getString('settings-interface-appearance-font')}
            </Typography>
            <div className="flex flex-col pt-1 pb-2">
              <Typography>
                {l10n.getString(
                  'settings-interface-appearance-font-description'
                )}
              </Typography>
            </div>
            <div className="settings-grid pb-4">
              <Dropdown
                control={control}
                name="appearance.fonts"
                placeholder={l10n.getString(
                  'settings-interface-appearance-font-placeholder'
                )}
                /* Supports multiple items by separating them with a comma */
                items={fontOptions.map((option) => ({
                  label: (
                    <span style={{ fontFamily: option.fontName }}>
                      {option.label}
                    </span>
                  ),
                  value: option.value,
                }))}
                alignment="left"
              />
            </div>

            <Typography variant="section-title">
              {l10n.getString('settings-interface-appearance-font_size')}
            </Typography>
            <div className="flex flex-col pt-1 pb-2">
              <Typography>
                {l10n.getString(
                  'settings-interface-appearance-font_size-description'
                )}
              </Typography>
            </div>
            <div className="settings-grid pb-4">
              <Range
                control={control}
                name="appearance.textSize"
                min={10}
                max={15}
                step={1}
                values={[
                  { value: 10, label: '10pt' },
                  { value: 11, label: '11pt' },
                  { value: 12, label: '12pt', defaultValue: true },
                  { value: 13, label: '13pt' },
                  { value: 14, label: '14pt' },
                  { value: 15, label: '15pt' },
                ]}
              />
            </div>

            <Typography variant="section-title">
              {l10n.getString('settings-interface-appearance-animations')}
            </Typography>
            <div className="flex flex-col pt-1 pb-2">
              <Typography>
                {l10n.getString(
                  'settings-interface-appearance-animations-description'
                )}
              </Typography>
            </div>
            <div className="settings-grid pb-4">
              <CheckBox
                variant="toggle"
                control={control}
                outlined
                name="appearance.animations"
                label={l10n.getString(
                  'settings-interface-appearance-animations-label'
                )}
              />
            </div>

            <Typography variant="section-title">
              {l10n.getString(
                'settings-interface-appearance-battery_indicator'
              )}
            </Typography>
            <div className="flex flex-col pt-1 pb-2">
              <Typography>
                {l10n.getString(
                  'settings-interface-appearance-battery_indicator-description'
                )}
              </Typography>
            </div>
            <div className="settings-grid pb-4">
              <CheckBox
                variant="toggle"
                control={control}
                outlined
                name="appearance.showBatteryIndicator"
                label={l10n.getString(
                  'settings-interface-appearance-battery_indicator-label'
                )}
              />
            </div>

            <Typography variant="section-title">
              {l10n.getString('settings-general-interface-lang')}
            </Typography>
            <div className="flex flex-col pt-1 pb-2">
              <Typography>
                {l10n.getString('settings-general-interface-lang-description')}
              </Typography>
            </div>
            <div className="settings-grid pb-4">
              <LangSelector alignment="left" />
            </div>
          </>
        </SettingsPagePaneLayout>
      </form>
    </SettingsPageLayout>
  );
}
