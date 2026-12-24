# Example: Phantomwall with Django
#
# Add to settings.py MIDDLEWARE:
#   "phantomwall.adapters.DjangoMiddleware"
#
# Or use this standalone demo:
#   pip install django phantomwall
#   python app.py

import os
import django
from django.conf import settings
from django.http import HttpResponse
from django.urls import path

os.environ.setdefault("DJANGO_SETTINGS_MODULE", __name__)

settings.configure(
    DEBUG=True,
    ROOT_URLCONF=__name__,
    SECRET_KEY="dev-only",
    MIDDLEWARE=[
        "phantomwall.adapters.DjangoMiddleware",
    ],
    ALLOWED_HOSTS=["*"],
)


def index(request):
    return HttpResponse(
        "<h1>Protected by Phantomwall</h1>"
        "<p>Price: $299.99</p>"
        "<p>Stock: 1,247 units</p>"
    )


urlpatterns = [
    path("", index),
]

django.setup()

if __name__ == "__main__":
    from django.core.management import execute_from_command_line

    execute_from_command_line(["app.py", "runserver", "0.0.0.0:8000"])
