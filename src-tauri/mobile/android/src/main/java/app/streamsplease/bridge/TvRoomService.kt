package app.streamsplease.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

class TvRoomService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val clock by lazy {
        val power = getSystemService(PowerManager::class.java)
        power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StreamsPlease:TvRoom").apply { setReferenceCounted(false) }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val channel = NotificationChannel(CHANNEL, "TV rooms", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        startForeground(NOTICE, notification())
        keepRoomActive()
    }

    private fun notification(): Notification {
        val builder = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Hosting a StreamsPlease room")
            .setContentText("Tap to control playback on your TV.")
            .setOngoing(true)
        packageManager.getLaunchIntentForPackage(packageName)?.let { intent ->
            val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            builder.setContentIntent(PendingIntent.getActivity(this, 0, intent, flags))
        }
        return builder.build()
    }

    private fun keepRoomActive() {
        clock.acquire(120_000L)
        handler.postDelayed(::keepRoomActive, 60_000L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_NOT_STICKY

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (clock.isHeld) clock.release()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "tv-rooms"
        private const val NOTICE = 1042

        fun update(context: Context, active: Boolean) {
            if (context.packageName != "app.streamsplease.mobile") return
            val service = Intent(context, TvRoomService::class.java)
            if (active) context.startForegroundService(service) else context.stopService(service)
        }
    }
}
