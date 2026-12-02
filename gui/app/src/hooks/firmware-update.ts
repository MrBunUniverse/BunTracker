import { BoardType, DeviceDataT } from 'solarxr-protocol';
import { cacheWrap } from './cache';
import semver from 'semver';
import { normalizedHash } from './crypto';

export interface FirmwareRelease {
  name: string;
  version: string;
  changelog: string;
  firmwareFiles: Partial<Record<BoardType, { url: string; digest: string }>>;
  userCanUpdate: boolean;
}

const firstAsset = (assets: any[], name: string) =>
  assets.find((asset: any) => asset.name === name && asset.browser_download_url);

const todaysRange = (deployData: [number, Date][]): number => {
  let maxRange = 0;
  for (const [range, date] of deployData) {
    if (Date.now() >= date.getTime()) maxRange = range;
  }
  return maxRange;
};

const checkUserCanUpdate = async (uuid: string, url: string, fwVersion: string) => {
  let deployDataJson: unknown = null;
  try {
    deployDataJson = JSON.parse(
      (await cacheWrap(
        `firmware-${fwVersion}-deploy`,
        async () => {
          const data = await window.electronAPI.ghGet({ type: 'asset', url });
          if (!data) {
            throw new Error(`Empty deploy metadata for ${fwVersion}`);
          }
          return JSON.stringify(data);
        },
        60 * 60 * 1000
      )) || 'null'
    );
  } catch (err) {
    console.error(
      `[firmware-update] Failed to fetch deploy metadata for ${fwVersion}:`,
      err
    );
    return false;
  }
  if (
    !deployDataJson ||
    typeof deployDataJson !== 'object' ||
    Array.isArray(deployDataJson)
  )
    return false;

  const deployData = (
    Object.entries(deployDataJson).map(([key, val]) => {
      return [parseFloat(key), new Date(val as string)];
    }) as [number, Date][]
  ).sort(([a], [b]) => a - b);

  if (deployData.find(([key]) => key > 1 || key <= 0)) return false; // values outside boundaries / cancel

  if (
    deployData.find(
      ([, date], index) =>
        index > 0 && date.getTime() < deployData[index - 1][1].getTime()
    )
  )
    return false; // Dates in the wrong order / cancel

  const todayUpdateRange = todaysRange(deployData);
  if (!todayUpdateRange) return false;

  // Make it so the hash change every version. Prevent the same user from getting the same delay
  return normalizedHash(`${uuid}-${fwVersion}`) <= todayUpdateRange;
};

export async function fetchCurrentFirmwareRelease(
  uuid: string
): Promise<FirmwareRelease | null> {
  if (!window.electronAPI) return null;

  let releases: unknown = null;
  try {
    releases = JSON.parse(
      (await cacheWrap(
        'firmware-releases',
        async () => {
          const data = await window.electronAPI.ghGet({ type: 'fw-releases' });
          if (!data) {
            throw new Error('Empty firmware releases response');
          }
          return JSON.stringify(data);
        },
        60 * 60 * 1000
      )) || 'null'
    );
  } catch (err) {
    console.error('[firmware-update] Failed to fetch firmware releases:', err);
    return null;
  }
  if (!Array.isArray(releases)) return null;

  const processedReleses: FirmwareRelease[] = [];
  for (const release of releases) {
    if (!release || typeof release !== 'object' || !Array.isArray(release.assets))
      continue;
    const fwAsset = firstAsset(release.assets, 'BOARD_SLIMEVR-firmware.bin');
    const fw12Asset = firstAsset(release.assets, 'BOARD_SLIMEVR_V1_2-firmware.bin');
    const deployAsset = firstAsset(release.assets, 'deploy.json');
    if (
      !deployAsset ||
      (!fwAsset && !fw12Asset) ||
      release.prerelease ||
      typeof release.tag_name !== 'string'
    )
      continue;

    let version = release.tag_name;
    if (version.charAt(0) === 'v') {
      version = version.substring(1);
    }

    const userCanUpdate = await checkUserCanUpdate(
      uuid,
      deployAsset.browser_download_url,
      version
    );
    const firmwareFiles: FirmwareRelease['firmwareFiles'] = {};
    if (fwAsset) {
      firmwareFiles[BoardType.SLIMEVR] = {
        url: fwAsset.browser_download_url,
        digest: fwAsset.digest,
      };
    }
    if (fw12Asset) {
      firmwareFiles[BoardType.SLIMEVR_V1_2] = {
        url: fw12Asset.browser_download_url,
        digest: fw12Asset.digest,
      };
    }
    processedReleses.push({
      name: release.name,
      version,
      changelog: release.body,
      firmwareFiles,
      userCanUpdate,
    });

    if (userCanUpdate) break; // Stop early if we found one valid update. No need to download more
  }
  return (
    processedReleses.find(({ userCanUpdate }) => userCanUpdate) ??
    processedReleses[0] ??
    null
  );
}

export function checkForUpdate(
  currentFirmwareRelease: FirmwareRelease,
  device: DeviceDataT
): 'can-update' | 'low-battery' | 'updated' | 'unavailable' | 'blocked' {
  if (!currentFirmwareRelease.userCanUpdate) return 'blocked';

  if (
    !device.hardwareInfo?.officialBoardType ||
    !semver.valid(currentFirmwareRelease.version) ||
    !semver.valid(device.hardwareInfo.firmwareVersion?.toString() ?? 'none')
  ) {
    return 'unavailable';
  }

  const canUpdate = semver.lt(
    device.hardwareInfo.firmwareVersion?.toString() ?? 'none',
    currentFirmwareRelease.version
  );

  if (
    ![BoardType.SLIMEVR, BoardType.SLIMEVR_V1_2].includes(
      device.hardwareInfo.officialBoardType
    )
  ) {
    return canUpdate ? 'unavailable' : 'updated';
  }

  if (
    canUpdate &&
    device.hardwareStatus?.batteryPctEstimate != null &&
    (device.hardwareStatus.batteryPctEstimate < 50 ||
      device.hardwareStatus.batteryPctEstimate > 200)
  ) {
    return 'low-battery';
  }

  return canUpdate ? 'can-update' : 'updated';
}
