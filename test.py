import requests
import sys
import datetime
from urllib.parse import urlencode


class BelloConst:
    BELLO_URL = "http://Bello.sangfor.com"
    BUILD_DETAIL = "http://Bello.sangfor.com/index.html#/build/detail"
    # 需要修改使用人的id和访问码
    USER_ID = "21554"  # 工号
    BELLO_CODE = "536de1fae2c2751200a9fc0fb8cae5f9"  # bello上取


class BelloAPI:
    def _get_bello_token(self, private_code):
        """
        获取bello token
        :param private_code: bello访问令牌
        :return:
        """
        get_token_url = "{0}/bello/users/token-get".format(BelloConst.BELLO_URL)
        data = {"account": BelloConst.USER_ID, "code": private_code}
        headers = {'Content-Type': 'application/json'}
        _data = requests.request(
            method="POST", url=get_token_url, json=data, headers=headers, verify=False
        ).json()["data"]
        try:
            return _data["accessToken"]
        except Exception:
            print(_data)
            raise

    def _get_vm_info_from_bello(self, ip, headers):
        """
        获取虚拟机信息
        :param ip: 虚拟机ip
        :param headers: 请求头
        :return:
        """
        get_vm_list_url = "{0}/bello/resource/vmrecords".format(BelloConst.BELLO_URL)
        ret = requests.request(
            method="GET", url=get_vm_list_url, headers=headers, verify=False
        ).json()
        result = ret["data"]
        if not result:
            sys.exit(1)
        get_vm_list_url = "{}?start=0&limit={}".format(get_vm_list_url, ret["total"])
        ret = requests.request(
            method="GET", url=get_vm_list_url, headers=headers, verify=False
        ).json()
        vm_list = ret["data"]
        vm_info = {}
        for vm in vm_list:
            if vm["ip"] == ip:
                vm_info["id"] = vm["id"]
                vm_info["sn"] = vm["uuid"]
                vm_info["os"] = vm["os"]
                vm_info["state"] = vm["state"]
                # 1代表安装中；2代表安装成功；
                vm_info["transState"] = vm["transState"]
                break
        if not bool(vm_info):
            return None
        return vm_info

    def deply_ai_paas(self,aipaas_vma_url):
        bello_token = self._get_bello_token(BelloConst.BELLO_CODE)
        deply_ai_paas_url = "{0}/bello/testbed/ai-paas/deploy".format(BelloConst.BELLO_URL)
        headers = {"Content-Type": "application/json", "authorization": bello_token}
        data = {
            "hci_ip": "10.109.96.120",  # 固化的hci环境
            "hci_username": "admin",
            "hci_password": "Test@123",
            "file_path": aipaas_vma_url,
            "ip": "10.109.96.111",     # 固化的aipaas的ip
            "cpu": 12,
            "mem_gb": 24,
            "disks": [150,50,100,300],
            "nics": []
        }
        ret = requests.request(
            method="POST", url=deply_ai_paas_url, json=data, headers=headers, verify=False
        ).json()
        print(ret)

if __name__ == '__main__':
    B = BelloAPI()
    # 指定要部署的aipaas的vma 制品链接
    aipaas_vma_url = "http://10.72.10.202/products/platform-pack/aipaas-develop-1.2.0/x86_64-20260331020029147-2146ab50-0bcc3ef8/platform-pack2.1.0_X86(20260331024257).vma"
    # 其他配置默认在deply_ai_paas里，需要按环境调整下
    B.deply_ai_paas(aipaas_vma_url)
