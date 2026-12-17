import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { IconDownload, IconRefresh, IconCheck, IconAlertCircle, IconInfoCircle } from '@tabler/icons-react';
import { Progress } from '@/components/ui/progress';
import { useAppLocale } from '@/localization/use-app-locale';

interface DownloadState {
  isDownloading: boolean;
  isDownloaded: boolean;
  progress: number;
  version?: string;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
}

export function AboutTab() {
  const { direction, locale } = useAppLocale();
  const isWindows = typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('windows');
  const [currentVersion, setCurrentVersion] = useState<string>('');
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [checking, setChecking] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const [downloadState, setDownloadState] = useState<DownloadState>({
    isDownloading: false,
    isDownloaded: false,
    progress: 0
  });

  useEffect(() => {
    console.log('AboutTab: Component mounted, loading version and checking for updates');
    loadCurrentVersion();

    const savedDownload = localStorage.getItem('downloaded-update');
    if (savedDownload) {
      try {
        const parsed = JSON.parse(savedDownload);
        setDownloadState(prev => ({
          ...prev,
          isDownloaded: true,
          version: parsed.version,
          progress: 100
        }));
      } catch (e) {
        localStorage.removeItem('downloaded-update');
      }
    }

    checkForUpdates();

    const cleanupProgress = window.electronAPI.onDownloadProgress((progress) => {
      console.log('AboutTab: Download progress:', progress);
      setDownloadState(prev => ({
        ...prev,
        isDownloading: true,
        progress: Math.round(progress.percent),
        bytesPerSecond: progress.bytesPerSecond,
        transferred: progress.transferred,
        total: progress.total
      }));
    });
    
    const cleanupDownloaded = window.electronAPI.onUpdateDownloaded((info) => {
      console.log('AboutTab: Update downloaded:', info);
      setDownloadState(prev => ({
        ...prev,
        isDownloading: false,
        isDownloaded: true,
        progress: 100,
        version: info.version
      }));
      localStorage.setItem('downloaded-update', JSON.stringify({ version: info.version, timestamp: Date.now() }));
      toast.success(`העדכון לגרסה ${info.version} הורד בהצלחה!`);
    });
    
    return () => {
      cleanupProgress();
      cleanupDownloaded();
    };
  }, []);

  const loadCurrentVersion = async () => {
    try {
      const version = await window.electronAPI.getAppVersion();
      setCurrentVersion(version);
    } catch (error) {
      console.error('Error getting app version:', error);
      setCurrentVersion('Unknown');
    }
  };

  const compareVersions = (current: string, latest: string): boolean => {
    const currentParts = current.split('.').map(Number);
    const latestParts = latest.split('.').map(Number);

    for (let i = 0; i < Math.max(currentParts.length, latestParts.length); i++) {
      const currentPart = currentParts[i] || 0;
      const latestPart = latestParts[i] || 0;

      if (latestPart > currentPart) {
        return true;
      } else if (latestPart < currentPart) {
        return false;
      }
    }
    return false;
  };

  const checkForUpdates = async (manual: boolean = false) => {
    try {
      setChecking(true);
      setUpdateError(null);
      console.log('AboutTab: Starting update check, manual:', manual);
      if (manual) {
        toast.info('בודק עדכונים...');
      }

      const savedDownload = localStorage.getItem('downloaded-update');
      const alreadyDownloaded = savedDownload ? JSON.parse(savedDownload) : null;

      console.log('AboutTab: Calling window.electronAPI.checkForUpdates()');
      const result = await window.electronAPI.checkForUpdates();
      console.log('AboutTab: checkForUpdates result:', result);
      setLastChecked(new Date());

      if (result.currentVersion) {
        setCurrentVersion(result.currentVersion);
      }

      if (result.available && result.version && compareVersions(result.currentVersion || currentVersion, result.version)) {
        setUpdateAvailable(true);
        setLatestVersion(result.version);
        
        const isSameVersionDownloaded = alreadyDownloaded && alreadyDownloaded.version === result.version;
        
        if (manual && !isSameVersionDownloaded && !downloadState.isDownloading) {
          toast.success(`נמצאה גרסה חדשה: ${result.version}`);
        }
      } else {
        setUpdateAvailable(false);
        setLatestVersion(null);
        if (manual) {
          if (result.message) {
            if (result.message.includes('No releases found') || result.message.includes('first version')) {
              toast.info('זוהי כנראה הגרסה הראשונה. עדכונים יהיו זמינים לאחר שחרור גרסאות חדשות.');
              toast.info(result.message);
            } else {
              toast.info(result.message);
            }
          } else {
            toast.success('הגרסה שלך היא העדכנית ביותר');
          }
        }
      }

      if (result.error) {
        setUpdateError(result.error);
        if (manual && (result.error.includes('ENOENT') || result.error.includes('app-update.yml'))) {
          toast.error('קובץ עדכונים לא נמצא. נא לבנות מחדש את האפליקציה.');
        } else if (manual && (result.error.includes('404') || result.error.includes('releases.atom'))) {
          toast.error('לא נמצאו עדכונים זמינים. ייתכן שזוהי הגרסה הראשונה או שהמאגר לא פורסם עדיין.');
        } else if (manual) {
          toast.error(`שגיאה בבדיקת עדכונים: ${result.error}`);
        }
      }
    } catch (error) {
      console.error('Error checking for updates:', error);
      if (manual) {
        toast.error('שגיאה בבדיקת עדכונים');
      }
    } finally {
      setChecking(false);
    }
  };

  const handleDownloadUpdate = async () => {
    try {
      console.log('AboutTab: Starting download update');
      setUpdateError(null);
      setDownloadState(prev => ({ ...prev, isDownloading: true, progress: 0 }));
      toast.info('מתחיל הורדת עדכון...');

      console.log('AboutTab: Calling window.electronAPI.downloadUpdate()');
      const result = await window.electronAPI.downloadUpdate();
      console.log('AboutTab: downloadUpdate result:', result);

      if (!result.success) {
        const errorMessage = result.error || 'Unknown error';
        setUpdateError(errorMessage);
        toast.error(`שגיאה בהורדת עדכון: ${errorMessage}`);
        setDownloadState(prev => ({ ...prev, isDownloading: false, progress: 0 }));
      }
    } catch (error) {
      console.error('Error downloading update:', error);
      setUpdateError(error instanceof Error ? error.message : 'Unknown error');
      toast.error('שגיאה בהורדת עדכון');
      setDownloadState(prev => ({ ...prev, isDownloading: false, progress: 0 }));
    }
  };

  const handleInstallUpdate = async () => {
    try {
      console.log('AboutTab: Starting install update');
      setUpdateError(null);
      toast.info('מתקין עדכון... האפליקציה תאותחל מחדש');

      console.log('AboutTab: Calling window.electronAPI.installUpdate()');
      const result = await window.electronAPI.installUpdate();
      // The user stayed to save open work.
      if (result?.canceled) return;
      console.log('AboutTab: installUpdate result:', result);

      if (result && result.success) {
        console.log('AboutTab: Install update successful, app should restart');
        localStorage.removeItem('downloaded-update');
      } else {
        console.error('AboutTab: Install update failed:', result?.error);
        const errorMessage = result?.error || 'העדכון לא מוכן להתקנה. נא להוריד את העדכון תחילה.';
        setUpdateError(errorMessage);
        toast.error(errorMessage);
      }
    } catch (error) {
      console.error('AboutTab: Error installing update:', error);
      setUpdateError(error instanceof Error ? error.message : 'Unknown error');
      toast.error('שגיאה בהתקנת עדכון');
    }
  };

  const handleOpenUpdateDownloadPage = async () => {
    try {
      const result = await window.electronAPI.openUpdateDownloadPage();
      if (!result.success) {
        toast.error(result.error || 'לא ניתן לפתוח את דף ההורדה');
        return;
      }

      toast.success('דף ההורדה נפתח בדפדפן');
    } catch (error) {
      console.error('Error opening update download page:', error);
      toast.error('שגיאה בפתיחת דף ההורדה');
    }
  };
  
  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };
  
  const formatSpeed = (bytesPerSecond: number): string => {
    return formatBytes(bytesPerSecond) + '/s';
  };

  return (
    <Card className="" dir={direction}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-start">
          <IconInfoCircle className="h-5 w-5" />
          אודות האפליקציה
        </CardTitle>
        <p className="text-start text-sm text-muted-foreground">מידע על הגרסה הנוכחית ועדכונים זמינים</p>
      </CardHeader>
      <CardContent>
        <div className="space-y-6">
          {/* Current Version Section */}
          <div className="flex items-center justify-between p-4 bg-secondary/20 rounded-lg border">
            <div className="text-start">
              <div className="font-semibold text-lg">Prysm</div>
              <div className="text-sm text-muted-foreground">
                גרסה נוכחית: <span className="font-mono">{currentVersion || 'טוען...'}</span>
              </div>
              {updateAvailable && latestVersion && (
                <div className="text-sm text-blue-600 dark:text-blue-400 mt-1">
                  גרסה חדשה: <span className="font-mono font-semibold">{latestVersion}</span>
                </div>
              )}
            </div>
            <div className="flex items-center gap-3">
              {!updateAvailable ? (
                <div className="flex items-center text-green-600 dark:text-green-400">
                  <IconCheck className="h-5 w-5" />
                </div>
              ) : (
                <div className="flex items-center text-blue-600 dark:text-blue-400">
                  <IconAlertCircle className="h-5 w-5" />
                </div>
              )}
              <div className="text-start">
                <div className="text-sm text-muted-foreground">
                  {!updateAvailable ? 'מעודכן' : 'עדכון זמין'}
                </div>
              </div>
            </div>
            
          </div>

          {updateAvailable && latestVersion && (
            <div className="p-4 bg-blue-50 dark:bg-blue-950/20 rounded-lg border border-blue-200 dark:border-blue-800">
              <h4 className="mb-3 flex items-center gap-2 text-start text-sm font-medium text-blue-800 dark:text-blue-200">
                <IconAlertCircle className="h-4 w-4" />
                {downloadState.isDownloaded
                  ? 'עדכון מוכן להתקנה'
                  : downloadState.isDownloading
                    ? 'מוריד עדכון...'
                    : 'עדכון חדש זמין'}
              </h4>
              <div className="mb-4 text-start text-sm text-blue-700 dark:text-blue-300">
                {downloadState.isDownloaded
                  ? `גרסה ${downloadState.version || latestVersion} הורדה בהצלחה ומוכנה להתקנה.`
                  : downloadState.isDownloading
                    ? `מוריד גרסה ${latestVersion}...`
                    : `גרסה ${latestVersion} זמינה להורדה. מומלץ לעדכן לגרסה האחרונה כדי ליהנות מתכונות חדשות ותיקוני באגים.`
                }
              </div>
              
              {downloadState.isDownloading && (
                <div className="mb-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-blue-700 dark:text-blue-300">
                    <span>{downloadState.progress}%</span>
                    <span>מוריד עדכון...</span>
                  </div>
                  <Progress value={downloadState.progress} className="h-2" />
                  {downloadState.bytesPerSecond && downloadState.transferred && downloadState.total && (
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{formatSpeed(downloadState.bytesPerSecond)}</span>
                      <span>{formatBytes(downloadState.transferred)} / {formatBytes(downloadState.total)}</span>
                    </div>
                  )}
                </div>
              )}
              
              <div className="flex gap-3 justify-start">
                {downloadState.isDownloaded ? (
                  <Button
                    onClick={handleInstallUpdate}
                    size="sm"
                    className="flex items-center gap-2"
                  >
                    התקן והפעל מחדש
                  </Button>
                ) : (
                  <>
                    <Button
                      onClick={handleInstallUpdate}
                      variant="outline"
                      size="sm"
                      className="flex items-center gap-2"
                      disabled={!downloadState.isDownloaded}
                    >
                      התקן עכשיו
                    </Button>
                    <Button
                      onClick={handleDownloadUpdate}
                      disabled={downloadState.isDownloading}
                      size="sm"
                      className="flex items-center gap-2"
                    >
                      {downloadState.isDownloading ? (
                        <>
                          <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                          מוריד...
                        </>
                      ) : (
                        <>
                          <IconDownload className="h-4 w-4" />
                          הורד עדכון
                        </>
                      )}
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}

          {isWindows && updateError && (
            <div className="rounded-lg border p-4 text-start">
              <div className="text-sm font-medium text-destructive mb-2">עדכון אוטומטי נכשל</div>
              <div className="text-xs text-muted-foreground mb-3 break-words">{updateError}</div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenUpdateDownloadPage}
                className="flex items-center gap-2 ml-auto"
              >
                <IconDownload className="h-4 w-4" />
                פתח הורדה ידנית
              </Button>
            </div>
          )}

          {/* Check for Updates Section */}
          <div className="flex items-center justify-between p-4 border rounded-lg">
            <div className="text-start">
              <div className="text-sm font-medium">בדיקת עדכונים</div>
              {lastChecked && (
                <div className="text-xs text-muted-foreground">
                  נבדק לאחרונה: {lastChecked.toLocaleTimeString(locale === 'fr' ? 'fr-FR' : locale === 'en' ? 'en-US' : 'he-IL', {
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </div>
              )}
            </div>
            <Button
              onClick={() => checkForUpdates(true)}
              disabled={checking}
              variant="outline"
              size="sm"
              className="flex items-center gap-2"
            >
              {checking ? (
                <>
                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  בודק...
                </>
              ) : (
                <>
                  <IconRefresh className="h-4 w-4" />
                  בדוק עדכונים
                </>
              )}
            </Button>
            
          </div>


          {/* App Information */}
          <div className="p-4 bg-muted/50 rounded-lg">
            <h4 className="mb-3 text-start text-sm font-medium">פרטי האפליקציה</h4>
            <div className="space-y-2 text-sm text-muted-foreground">
              <div className="flex justify-between">
              <span>גרסה:</span>

                <span className="font-mono">{currentVersion}</span>
              </div>
              <div className="flex justify-between">
                <span>שם:</span>
                <span>Prysm</span>
              </div>
              <div className="flex justify-between">
                <span>תיאור:</span>
                <span>מערכת ניהול לאופטיקאים</span>
              </div>
              <div className="flex justify-between">
                <span>© זכויות יוצרים:</span>
                <span className="font-mono">{new Date().getFullYear()}</span>
              </div>
            </div>
          </div>

          {/* Release Notes Link */}
          <div className="rounded-lg border p-4 text-center">
            <div className="text-sm text-muted-foreground mb-2">
              רוצה לראות מה חדש?
            </div>
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                window.open('https://github.com/daniel5426/opticai/releases', '_blank');
              }}
              className="text-blue-600 dark:text-blue-400"
            >
              הצג הערות שחרור
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
