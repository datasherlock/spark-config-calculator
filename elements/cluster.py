# MIT License
#
# Copyright (c) 2024 www.jeromerajan.com
#
# Author: Jerome Rajan
# Created: 2024
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.

import streamlit as st

class ClusterConfig:
    def __init__(self, cluster):
        self.cluster = cluster
        self.num_workers = None
        self.cluster_name = None
        self.region = None
        self.capacity_scheduler = None

    def _get_scheduler_help_notes(self):
        return """
        - This property is set in the capacity-scheduler.xml file.  
        ``` 
            <name>yarn.scheduler.capacity.resource-calculator</name>
            <value>org.apache.hadoop.yarn.util.resource.DominantResourceCalculator</value>
        ```  
        - 
        ```
            <name>yarn.scheduler.capacity.resource-calculator</name>
            <value>org.apache.hadoop.yarn.util.resource.DefaultResourceCalculator</value>
        ```
        - Using the `DominantResourceCalculator` means that the capacity scheduler will consider - the available YARN memory & the YARN cpu-vcores while scheduling containers. This is especially recommended  if the workloads are CPU bound. You may observe some under-utilization of memory if the Memory to CPU ratio is high.
        - Using the `DefaultResourceCalculator` means that the capacity scheduler will consider ONLY the available YARN memory while scheduling containers.  It leaves the responsibility of managing CPU resources to the operating system and the underlying hardware. If the workloads are CPU bound, it is recommended to use the `DominantResourceCalculator`
        """

    def configure_cluster(self):
        with self.cluster:
            container_configs = st.container(border=True)
            self.num_workers = container_configs.number_input(
                "Enter number of worker nodes", 1, 100,
                help="Managed Spark clusters like Dataproc require at least 2 worker nodes"
            )
            self.cluster_name = container_configs.text_input("Enter cluster name", value="demo-cluster")
            self.region = container_configs.text_input("Enter GCP region", value="us-central1")

            self.capacity_scheduler = container_configs.selectbox(
                "Capacity Scheduler",
                options=["Default Resource Calculator", "Dominant Resource Calculator"],
                help=self._get_scheduler_help_notes()
            )
            if self.capacity_scheduler == "Dominant Resource Calculator":
                container_configs.warning("*The Dominant Resource Calculator calculations are still WIP.")

    def get_configs(self):
        return self.num_workers, self.capacity_scheduler, self.cluster_name, self.region

