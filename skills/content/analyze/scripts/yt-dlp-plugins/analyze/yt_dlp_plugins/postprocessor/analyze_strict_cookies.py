"""Use the standard-library transport without cookies in this yt-dlp process."""
from yt_dlp import YoutubeDL
from yt_dlp.extractor.common import InfoExtractor
from yt_dlp.cookies import YoutubeDLCookieJar
from yt_dlp.downloader.external import FFmpegFD
from yt_dlp.utils import DownloadError
from yt_dlp.networking._urllib import UrllibRH
from yt_dlp.networking.common import RequestDirector
from yt_dlp.postprocessor.common import PostProcessor


def discard(*args, **kwargs):
    pass


def prepare_headers(self, request, headers):
    for header in ("Cookie", "Cookie2", "Authorization"):
        headers.pop(header, None)


def use_default_cookie_jar(send):
    def request(self, req):
        req.extensions.pop("impersonate", None)
        req.extensions.pop("cookiejar", None)
        return send(self, req)

    return request


def refuse_external_download(*args, **kwargs):
    raise DownloadError("This stream requires an external network downloader; Analyze uses cookie-free transport.")


class AnalyzeStrictCookiesPP(PostProcessor):
    def __init__(self, downloader=None):
        super().__init__(downloader)
        InfoExtractor._set_cookie = discard
        YoutubeDL._set_cookie = discard
        YoutubeDLCookieJar.set_cookie = discard
        YoutubeDLCookieJar.extract_cookies = discard
        YoutubeDLCookieJar.add_cookie_header = discard

        # urllib uses the disabled cookie jar even when a response redirects.
        RequestDirector._get_handlers = lambda director, request: [director.handlers["Urllib"]]
        RequestDirector.send = use_default_cookie_jar(RequestDirector.send)
        UrllibRH._prepare_headers = prepare_headers

        # Some HLS streams can fall back to ffmpeg, which would bypass the request director.
        # Merging local files uses a separate postprocessor and remains available.
        FFmpegFD.real_download = refuse_external_download

    def run(self, info):
        return [], info
